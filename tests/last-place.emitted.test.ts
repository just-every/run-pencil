import { createHmac, randomUUID } from 'node:crypto'
import { expect } from 'vitest'
import { contract } from '../src/test/contract'
import { accessToken, seconds } from '../src/base/agent-door/conformance/crypto.mjs'
import { signedWorker } from './helpers/signed-worker'
import { workshop } from './helpers/checkout'
import { orderForm, payOrder, placeOrders } from './agent-door/order-fixture.mjs'
import stripe from './agent-door/stripe-network.mjs'

contract(['PAY-001', 'RESP-009'], 'the paid last place ends the other open checkouts, and one already paid still counts', async () => {
  const references = new Map<string, URLSearchParams>(), expired: string[] = [], alreadyPaid = new Set<string>(), unreachable = new Set<string>()
  let whileCreating = async () => {}
  const session = (id: string, status = 'open', payment_status = 'unpaid') => Response.json({ id, status, payment_status, livemode: false,
    url: 'https://checkout.stripe.com/c/pay/' + id, expires_at: seconds() + 3600 })
  const worker = await signedWorker(async request => {
    const url = new URL(request.url)
    if (url.origin !== 'https://api.stripe.com') throw Error('Unexpected destination')
    if (url.pathname === '/v1/checkout/sessions') {
      const form = new URLSearchParams(await request.text()), id = 'cs_place_' + (references.size + 1)
      references.set(id, form)
      await whileCreating()
      return session(id)
    }
    const id = url.pathname.match(/^\/v1\/checkout\/sessions\/(cs_\w+)(?:\/expire)?$/)![1]
    if (unreachable.has(id)) return new Response(null, { status: 503 })
    if (alreadyPaid.has(id)) return request.method === 'POST' ? new Response(null, { status: 400 }) : session(id, 'complete', 'paid')
    expired.push(id)
    return session(id, 'expired')
  })
  const { api, door } = worker
  try {
    const { base, path, start, webhookSecret } = await workshop(worker)
    const send = async (type: string, object: object, id = 'evt_' + randomUUID()) => {
      const created = seconds(), body = JSON.stringify({ id, created, type, livemode: false, data: { object } })
      const reply = await door.request('/api/public/payments/stripe', { method: 'POST', body, headers: { 'Content-Type': 'application/json',
        'Stripe-Signature': 't=' + created + ',v1=' + createHmac('sha256', webhookSecret).update(created + '.' + body).digest('hex') } })
      return (await reply.json()).outcome
    }
    const pay = (id: string, event?: string) => send('checkout.session.completed', { id, payment_status: 'paid', payment_intent: 'pi_' + id, amount_subtotal: 1900,
      amount_total: 1900, client_reference_id: references.get(id)!.get('client_reference_id') }, event)
    const comeBack = (id: string) => api(base + '/payments/return', { outcome: 'cancel',
      token: new URL(references.get(id)!.get('cancel_url')!).searchParams.get('payment-key') })
    const { flow } = await api(path + '/draft')
    await api(path + '/publish', { expectedVersion: flow.draftVersion, targetCompletedResponses: 2 })
    const guests = await Promise.all(Array.from({ length: 6 }, () => start()))
    await new Promise(resolve => setTimeout(resolve, 5100))
    const orders = await Promise.all(guests.slice(0, 5).map(guest => api(base + '/responses', guest)))
    const [first, last, waiting, quick, refused] = orders.map(order => order.payment.checkoutSessionId as string)
    expect(await pay(first)).toBe('applied')
    expect(expired).toEqual([])
    // While a place is free, a refused card leads back to the same open checkout.
    expect(await send('payment_intent.payment_failed', { id: 'pi_refused', metadata: { pencil_response: orders[4].responseId, pencil_attempt: '1' } })).toBe('applied')
    expect(await comeBack(refused)).toMatchObject({ state: 'unconfirmed', canEnd: true, checkoutUrl: orders[4].payment.checkoutUrl })
    alreadyPaid.add(quick)
    unreachable.add(refused)
    // The last place sells while Stripe is still making a sixth checkout. That one is ended before anybody can pay on it.
    const sale = 'evt_' + randomUUID(), closedFlow = { title: 'Workshop', slug: 'workshop' }
    let sold: string | undefined
    whileCreating = async () => { sold = await pay(last, sale) }
    const late = await api(base + '/responses', guests[5])
    expect(sold).toBe('applied')
    expect(late).toMatchObject({ payment: { state: 'cancelled', endedCheckout: 'cs_place_6' }, closedFlow })
    expect(late.payment).not.toHaveProperty('checkoutUrl')
    expect(expired).toEqual([waiting, 'cs_place_6'])
    const states = async () => Object.fromEntries((await api('/api/app/payments')).payments.map((row: { responseId: string; state: string }) => [row.responseId, row.state]))
    const [a, b, c, d, e] = orders.map(order => order.responseId as string)
    expect(await states()).toEqual({ [a]: 'paid', [b]: 'paid', [c]: 'cancelled', [d]: 'pending', [e]: 'failed', [late.responseId]: 'cancelled' })
    // Nobody is sent back to pay for a place that is gone, by the return link or by the tab they left open.
    const { supportCode } = orders[2]
    expect(await comeBack(waiting)).toEqual({ state: 'closed', supportCode, payment: { state: 'cancelled' }, closedFlow })
    expect(await api(base + '/responses', guests[2])).toMatchObject({ payment: { state: 'cancelled', endedCheckout: waiting }, closedFlow })
    expect(await comeBack(refused)).toEqual({ state: 'unconfirmed', canEnd: true, placeGone: true, supportCode: orders[4].supportCode })
    // Stripe delivers the sale again: the checkout it could not end the first time ends now.
    unreachable.delete(refused)
    expect(await pay(last, sale)).toBe('duplicate')
    expect(await states()).toMatchObject({ [e]: 'cancelled' })
    // Money taken before Stripe could be asked is never hidden.
    expect(await pay(quick)).toBe('applied')
    expect(await states()).toMatchObject({ [c]: 'cancelled', [d]: 'paid' })
    // None of these visits opened a checkout of its own.
    expect(references.size).toBe(6)
    // Closing the form by hand leaves whoever is already paying their chance, but only up to the last place.
    whileCreating = async () => {}
    const publish = async (limits: object) => door.personRequest(path + '/publish', { method: 'POST', body: JSON.stringify({ expectedVersion: (await api(path + '/draft')).flow.draftVersion, ...limits }) })
    // Three places are paid. The limit is all places of the form, so one more place is 4, and 1 is refused.
    expect((await publish({ targetCompletedResponses: 1 })).status).toBe(400)
    expect(await (await publish({ targetCompletedResponses: 4 })).json()).toMatchObject({ status: 'open', currentLimits: { targetCompletedResponses: 4, counted: 3 } })
    const paying = await Promise.all([start(), start(), start()])
    // Published again while they answer. The number stays, and the last place is one place on both publications.
    expect(await (await publish({})).json()).toMatchObject({ status: 'open', currentLimits: { targetCompletedResponses: 4, counted: 3 } })
    paying.push(await start())
    await new Promise(resolve => setTimeout(resolve, 5100))
    const [inTime, beaten, erased, newcomer] = await Promise.all(paying.map(guest => api(base + '/responses', guest)))
    // Erasing somebody ends the checkout they could still pay on.
    await api('/api/app/responses/' + erased.responseId, undefined, 'DELETE')
    expect(expired.at(-1)).toBe(erased.payment.checkoutSessionId)
    await api(path + '/close', {})
    expect(await pay(inTime.payment.checkoutSessionId)).toBe('applied')
    expect(await states()).toMatchObject({ [inTime.responseId]: 'paid', [beaten.responseId]: 'cancelled', [newcomer.responseId]: 'cancelled' })
  } finally { await worker.runtime.dispose() }
}, 60_000)

contract(['RESP-009', 'FLOW-016'], 'ten people on two publications race for the last place, and one gets it', async () => {
  const worker = await signedWorker(async () => { throw Error('Nothing is sent or paid here') })
  try {
    const { api, door } = worker, base = '/api/public/flows/course'
    const { id } = await api('/api/app/flows', { title: 'Course', slug: 'course' }), path = '/api/app/flows/' + id
    const flow = async () => (await api(path + '/draft')).flow
    for (const step of [{ kind: 'question', questionType: 'short_text', prompt: 'Name', required: true }, { kind: 'completion', questionType: null, prompt: 'Thank you' }]) {
      await api(path + '/draft/steps', { step, expectedVersion: (await flow()).draftVersion })
    }
    const [question] = (await api(path + '/draft')).steps
    const publish = async (limits: object) => api(path + '/publish', { expectedVersion: (await flow()).draftVersion, ...limits, answerMail: 'off' })
    const open = (people: number) => Promise.all(Array.from({ length: people }, () => api(base + '/sessions', { source: 'direct', deviceClass: 'desktop' })))
    const answer = async ({ sessionId, sessionToken, loadTime }: Record<string, string>) => (await door.request(base + '/responses', { method: 'POST',
      headers: { Origin: 'https://forms.example.test', 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId, sessionToken, loadTime, idempotencyKey: randomUUID(), answers: [{ stepId: question.id, value: 'Sam' }] }) })).status
    await publish({ targetCompletedResponses: 3 })
    const earlier = await open(7)
    await publish({ targetCompletedResponses: 3 })
    const current = await open(6)
    await new Promise(resolve => setTimeout(resolve, 5100))
    expect([await answer(earlier[0]), await answer(current[0])]).toEqual([201, 201])
    const race = await Promise.all([...earlier.slice(1, 6), ...current.slice(1)].map(answer))
    expect(race.filter(status => status === 201)).toHaveLength(1)
    expect(await flow()).toMatchObject({ status: 'closed', currentLimits: { targetCompletedResponses: 3, counted: 3 } })
    // Without a free place a new publication stays closed. With one more place, the earlier publication does not open again.
    expect(await publish({})).toMatchObject({ status: 'closed' })
    expect((await door.personRequest(path + '/reopen', { method: 'POST', body: '{}' })).status).toBe(400)
    expect(await publish({ targetCompletedResponses: 4 })).toMatchObject({ status: 'open' })
    expect(await answer(earlier[6])).not.toBe(201)
    expect((await flow()).currentLimits).toMatchObject({ targetCompletedResponses: 4, counted: 3 })
  } finally { await worker.runtime.dispose() }
}, 60_000)

contract(['PAY-001', 'PAY-005', 'RESP-009'], 'somebody who got part of the money back keeps their place', async () => {
  const asked: string[] = []
  const worker = await signedWorker(request => { asked.push(new URL(request.url).pathname); return stripe.fetch(request) })
  try {
    const { api, door } = worker, shop = await orderForm(api)
    const flow = async () => (await api(shop.path + '/draft')).flow
    await api(shop.path + '/publish', { expectedVersion: (await flow()).draftVersion, targetCompletedResponses: 2 })
    const [first] = await placeOrders(api, door.request, shop, [{ email: 'priya@buyer.example', seats: 2 }])
    await api('/api/app/payments/' + first.order + '/refund', { amount: 4800, confirm: true })
    const [mia] = await placeOrders(api, door.request, shop, [{ email: 'mia@buyer.example', seats: 1, paid: false }, { email: 'aria@buyer.example', seats: 1 }])
    // The list of forms says why it is closed.
    const listed = async () => (await api('/api/app/dashboard')).find((form: { id: string }) => form.id === shop.flowId)
    expect(await listed()).toMatchObject({ status: 'closed', closedAtLimit: true })
    // A privacy request asks Stripe to end an open checkout, and is done even when Stripe refuses.
    const ending = `/v1/checkout/sessions/cs_test_${mia.order}_1/expire`, before = asked.filter(path => path === ending).length
    expect(await api('/api/app/privacy/erase', { identifier: 'mia@buyer.example', confirm: true })).toMatchObject({ completed: true, counts: { responses: 1 } })
    expect(asked.filter(path => path === ending)).toHaveLength(before + 1)
    // The whole amount back gives the place back.
    expect((await door.personRequest(shop.path + '/reopen', { method: 'POST', body: '{}' })).status).toBe(400)
    await api('/api/app/payments/' + first.order + '/refund', { amount: 4800, confirm: true })
    await api(shop.path + '/reopen', {})
    expect(await listed()).toMatchObject({ status: 'open', closedAtLimit: false })
    // Noah had the form open when it was published again. His place is the last one of the form, whichever publication he saw.
    const noah = placeOrders(api, door.request, shop, [{ email: 'noah@buyer.example', seats: 1 }])
    await new Promise(resolve => setTimeout(resolve, 1000))
    await api(shop.path + '/publish', { expectedVersion: (await flow()).draftVersion })
    expect((await flow()).currentLimits).toMatchObject({ targetCompletedResponses: 2, counted: 1 })
    await noah
    expect(await flow()).toMatchObject({ status: 'closed', currentLimits: { targetCompletedResponses: 2, deadlineAt: null, counted: 2 } })
    // An agent reads the places that are paid with the owner's payment read, and the limits themselves without it.
    const seen = async (scope: string) => (await door.tool('pencil.flows.read', { flowId: shop.flowId }, { token: await accessToken(door, { scope }) })).result.structuredContent.flow.currentLimits
    expect(await seen('pencil.flows.read pencil.payments.read')).toEqual({ targetCompletedResponses: 2, deadlineAt: null, counted: 2 })
    expect(await seen('pencil.flows.read')).toEqual({ targetCompletedResponses: 2, deadlineAt: null, counted: null })
    // Omar sends his answers and pays only after the next publication: an open checkout holds no place until then. A part refund keeps it.
    await api(shop.path + '/publish', { expectedVersion: (await flow()).draftVersion, targetCompletedResponses: 5 })
    const [omar] = await placeOrders(api, door.request, shop, [{ email: 'omar@buyer.example', seats: 1, paid: false }])
    await api(shop.path + '/publish', { expectedVersion: (await flow()).draftVersion })
    expect((await flow()).currentLimits).toMatchObject({ targetCompletedResponses: 5, counted: 2 })
    await payOrder(door.request, shop, omar)
    expect((await flow()).currentLimits).toMatchObject({ counted: 3 })
    await api('/api/app/payments/' + omar.order + '/refund', { amount: 100, confirm: true })
    expect((await flow()).currentLimits).toMatchObject({ counted: 3 })
    // The next course is free. Whoever still pays on the earlier publication stays a paid order for an agent without that read.
    const [pia] = await placeOrders(api, door.request, shop, [{ email: 'pia@buyer.example', seats: 1, paid: false }])
    const { steps } = await api(shop.path + '/draft'), last = (kind: string) => steps.find((step: { kind: string }) => step.kind === kind).id
    const { prompt, questionSettings } = shop.steps[1]
    await api(shop.path + '/draft', { stepId: shop.steps[1].id, prompt, required: true, questionSettings, nextStepId: last('completion'), expectedVersion: (await flow()).draftVersion }, 'PUT')
    await api(shop.path + '/draft/steps/' + last('payment'), { expectedVersion: (await flow()).draftVersion }, 'DELETE')
    await api(shop.path + '/publish', { expectedVersion: (await flow()).draftVersion })
    await payOrder(door.request, shop, pia)
    expect(await seen('pencil.flows.read pencil.payments.read')).toMatchObject({ counted: 4 })
    expect(await seen('pencil.flows.read')).toMatchObject({ counted: null })
  } finally { await worker.runtime.dispose() }
}, 60_000)
