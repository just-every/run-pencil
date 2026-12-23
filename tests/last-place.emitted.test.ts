import { createHmac, randomUUID } from 'node:crypto'
import { expect } from 'vitest'
import { contract } from '../src/test/contract'
import { seconds } from '../src/base/agent-door/conformance/crypto.mjs'
import { signedWorker } from './helpers/signed-worker'
import { workshop } from './helpers/checkout'

contract(['PAY-001', 'RESP-009'], 'the paid last place ends the other open checkouts, and one already paid still counts', async () => {
  const references = new Map<string, URLSearchParams>(), expired: string[] = [], alreadyPaid = new Set<string>(), unreachable = new Set<string>()
  const session = (id: string, status = 'open', payment_status = 'unpaid') => Response.json({ id, status, payment_status, livemode: false,
    url: 'https://checkout.stripe.com/c/pay/' + id, expires_at: seconds() + 3600 })
  const worker = await signedWorker(async request => {
    const url = new URL(request.url)
    if (url.origin !== 'https://api.stripe.com') throw Error('Unexpected destination')
    if (url.pathname === '/v1/checkout/sessions') {
      const id = 'cs_place_' + (references.size + 1)
      references.set(id, new URLSearchParams(await request.text()))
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
    const send = async (type: string, object: object) => {
      const created = seconds(), body = JSON.stringify({ id: 'evt_' + randomUUID(), created, type, livemode: false, data: { object } })
      const reply = await door.request('/api/public/payments/stripe', { method: 'POST', body, headers: { 'Content-Type': 'application/json',
        'Stripe-Signature': 't=' + created + ',v1=' + createHmac('sha256', webhookSecret).update(created + '.' + body).digest('hex') } })
      return (await reply.json()).outcome
    }
    const pay = (id: string) => send('checkout.session.completed', { id, payment_status: 'paid', payment_intent: 'pi_' + id, amount_subtotal: 1900,
      amount_total: 1900, client_reference_id: references.get(id)!.get('client_reference_id') })
    const comeBack = (id: string) => api(base + '/payments/return', { outcome: 'cancel',
      token: new URL(references.get(id)!.get('cancel_url')!).searchParams.get('payment-key') })
    const { flow } = await api(path + '/draft')
    await api(path + '/publish', { expectedVersion: flow.draftVersion, targetCompletedResponses: 2 })
    const guests = await Promise.all(Array.from({ length: 5 }, () => start()))
    await new Promise(resolve => setTimeout(resolve, 5100))
    const orders = await Promise.all(guests.map(guest => api(base + '/responses', guest)))
    const [first, last, waiting, quick, refused] = orders.map(order => order.payment.checkoutSessionId as string)
    expect(await pay(first)).toBe('applied')
    expect(expired).toEqual([])
    // While a place is free, a refused card leads back to the same open checkout.
    expect(await send('payment_intent.payment_failed', { id: 'pi_refused', metadata: { pencil_response: orders[4].responseId, pencil_attempt: '1' } })).toBe('applied')
    expect(await comeBack(refused)).toMatchObject({ state: 'unconfirmed', canEnd: true, checkoutUrl: orders[4].payment.checkoutUrl })
    alreadyPaid.add(quick)
    unreachable.add(refused)
    expect(await pay(last)).toBe('applied')
    expect(expired).toEqual([waiting])
    const states = async () => Object.fromEntries((await api('/api/app/payments')).payments.map((row: { responseId: string; state: string }) => [row.responseId, row.state]))
    const [a, b, c, d, e] = orders.map(order => order.responseId as string)
    expect(await states()).toEqual({ [a]: 'paid', [b]: 'paid', [c]: 'cancelled', [d]: 'pending', [e]: 'failed' })
    // Nobody is sent back to pay for a place that is gone, by the return link or by the tab they left open.
    const { supportCode } = orders[2], closedFlow = { title: 'Workshop', slug: 'workshop' }
    expect(await comeBack(waiting)).toEqual({ state: 'closed', supportCode, payment: { state: 'cancelled' }, closedFlow })
    expect(await api(base + '/responses', guests[2])).toMatchObject({ payment: { state: 'cancelled', endedCheckout: waiting }, closedFlow })
    expect(await comeBack(refused)).toEqual({ state: 'unconfirmed', canEnd: true, placeGone: true, supportCode: orders[4].supportCode })
    unreachable.delete(refused)
    // Money taken before Stripe could be asked is never hidden.
    expect(await pay(quick)).toBe('applied')
    expect(await states()).toMatchObject({ [c]: 'cancelled', [d]: 'paid' })
    // None of these visits opened a checkout of its own.
    expect(references.size).toBe(5)
  } finally { await worker.runtime.dispose() }
}, 60_000)
