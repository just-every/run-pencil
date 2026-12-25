import { createHmac, randomUUID } from 'node:crypto'
import { expect, vi } from 'vitest'
import { contract } from '../src/test/contract'
import { accessToken, autonomousPolicy, heldPolicy, seconds } from '../src/base/agent-door/conformance/crypto.mjs'
import { signedWorker } from './helpers/signed-worker'
import { stripePages, workshop } from './helpers/checkout'
import { orderForm, payOrder, placeOrders } from './agent-door/order-fixture.mjs'
import stripe from './agent-door/stripe-network.mjs'

type Worker = Awaited<ReturnType<typeof signedWorker>>
/** More people are paying than places are left, as in a store from before an open checkout held its place. */
const setPlaces = async (worker: Worker, path: string, places: number) => (await worker.runtime.getD1Database('DB'))
  .prepare('UPDATE flow_revisions SET target_completed_responses = ? WHERE flow_id = ? AND is_current = 1').bind(places, path.split('/').at(-1)).run()

/** The workshop with limited places, on a clock the test moves. */
async function limited(places: number, settings: object = {}) {
  vi.useFakeTimers({ toFake: ['Date'] })
  const stripe = stripePages(), mail: Array<{ to: string; subject: string; text: string }> = []
  const worker = await signedWorker(async request => {
    if (new URL(request.url).origin === 'https://api.stripe.com') return stripe.fetch(request)
    mail.push(await request.json() as typeof mail[number])
    return new Response(null, { status: 202 })
  })
  const { api, door } = worker, shop = await workshop(worker), { path, base, webhookSecret } = shop
  const flow = async () => (await api(path + '/draft')).flow
  const publish = async (limits: object) => api(path + '/publish', { expectedVersion: (await flow()).draftVersion, ...limits })
  if (Object.keys(settings).length) {
    const step = (await api(path + '/draft')).steps.find((step: { kind: string }) => step.kind === 'payment')
    await api(path + '/draft', { stepId: step.id, prompt: step.prompt, required: step.required, nextStepId: step.nextStepId, expectedVersion: (await flow()).draftVersion,
      questionSettings: { ...step.questionSettings, payment: { ...step.questionSettings.payment, ...settings } } }, 'PUT')
  }
  await api(path + '/notifications', { mode: 'off' }, 'PUT')
  await publish({ targetCompletedResponses: places })
  // Every request comes from an address of its own, unless the test names one.
  let visitor = 0
  const send = async (url: string, body: object, headers = {}) => {
    const reply = await worker.runtime.dispatchFetch('https://forms.example.test' + url, { method: 'POST', body: JSON.stringify(body), headers: { Host: 'forms.example.test',
      Origin: 'https://forms.example.test', 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.' + ++visitor, 'X-Test-Clock': String(Date.now()), ...headers } })
    return { status: reply.status, body: await reply.json() }
  }
  const wait = (minutes: number) => { vi.setSystemTime(Date.now() + minutes * 60_000) }
  /** People who opened the form and may send their answers now. */
  const visitors = async (people: number, collectorKey?: string) => {
    const guests = await Promise.all(Array.from({ length: people }, async () => {
      const { sessionId, sessionToken, loadTime } = await api(base + '/sessions', { source: 'direct', deviceClass: 'desktop', collectorKey })
      return { ...await shopAnswers(shop), sessionId, sessionToken, loadTime, idempotencyKey: randomUUID() }
    }))
    wait(0.1)
    return guests
  }
  const submit = (guest: object, headers = {}) => send(base + '/responses', guest, headers)
  const order = async (headers = {}) => {
    const [guest] = await visitors(1), { status, body } = await submit(guest, headers)
    expect(status, JSON.stringify(body)).toBe(201)
    return { guest, id: body.responseId as string, page: body.payment.checkoutSessionId as string }
  }
  return { ...worker, get runtime() { return worker.runtime }, ...shop, stripe, mail, flow, publish, send, wait, visitors, submit, order,
    places: async () => { const { counted, held } = (await flow()).currentLimits; return { counted, held } },
    view: async () => (await (await door.request(base, {})).json()).closedFlow,
    event: async (page: string, type?: string) => (await (await door.request('/api/public/payments/stripe', stripe.event(page, webhookSecret, type))).json()).outcome,
    leave: async (page: string) => (await send(base + '/payments/return', { outcome: 'cancel', token: new URL(stripe.pages.get(page)!.form.get('cancel_url')!).searchParams.get('payment-key') })).body,
    states: async () => Object.fromEntries((await api('/api/app/payments')).payments.map((row: { responseId: string; state: string }) => [row.responseId, row.state])),
    minute: async () => { wait(1); expect((await (await worker.runtime.getWorker()).scheduled({ scheduledTime: new Date() })).outcome).toBe('ok') },
    async close() { vi.useRealTimers(); await worker.runtime.dispose() } }
}
async function shopAnswers({ start }: Awaited<ReturnType<typeof workshop>>) { return { answers: (await start()).answers } }

contract(['PAY-001', 'RESP-009'], 'ten buyers on two links open checkouts for the last place, and one page is made', async () => {
  const shop = await limited(2)
  try {
    const { api, path, base, stripe, door } = shop
    const first = await shop.order()
    expect(stripe.pay(first.page)).toBe(true)
    expect(await shop.event(first.page)).toBe('applied')
    const { publicKey } = await api(path + '/collectors', { name: 'Members', channel: 'web' })
    const buyers = [...await shop.visitors(5), ...await shop.visitors(5, publicKey)], late = await shop.visitors(1)
    const race = await Promise.all(buyers.map(guest => shop.submit(guest)))
    expect(race.filter(reply => reply.status === 201)).toHaveLength(1)
    const held = { places: 1, minutes: 36 }, message = 'Someone is paying for the last place right now. If they do not finish, the place is free again. Try again in 36 minutes.'
    for (const reply of race.filter(reply => reply.status !== 201)) expect(reply).toMatchObject({ status: 409, body: { error: 'FLOW_CLOSED', message, closedFlow: { held } } })
    expect(stripe.pages.size).toBe(2)
    // The same click again is the same checkout. A new visitor reads the same truth, and the owner and the agent see both numbers.
    const winner = race.findIndex(reply => reply.status === 201), page = race[winner].body.payment.checkoutSessionId
    expect((await shop.submit(buyers[winner])).body.payment.checkoutSessionId).toBe(page)
    expect(await shop.view()).toMatchObject({ message, held })
    expect(await shop.places()).toEqual({ counted: 1, held: 1 })
    const read = async (scope: string) => (await door.tool('pencil.flows.read', { flowId: path.split('/').at(-1) }, { token: await accessToken(door, { scope }) })).result.structuredContent.flow.currentLimits
    expect(await read('pencil.flows.read pencil.payments.read')).toMatchObject({ targetCompletedResponses: 2, counted: 1, held: 1 })
    expect(await read('pencil.flows.read')).toMatchObject({ counted: null, held: null })
    // Another publication has the same places, and the same one is held.
    expect(await shop.publish({})).toMatchObject({ status: 'open', currentLimits: { counted: 1, held: 1 } })
    expect((await shop.submit(late[0])).status).toBe(409)
    expect((await shop.send(base + '/sessions', { source: 'direct', deviceClass: 'desktop' })).status).toBe(409)
    expect(stripe.pay(page)).toBe(true)
    expect(await shop.event(page)).toBe('applied')
    expect(await shop.flow()).toMatchObject({ status: 'closed', currentLimits: { counted: 2, held: 0 } })
    expect(await shop.view()).not.toHaveProperty('held')
    expect(shop.mail).toEqual([])
  } finally { await shop.close() }
}, 60_000)

contract(['PAY-001', 'RESP-009'], 'a held place is free again when its page ends, and never while the page can be paid', async () => {
  const shop = await limited(1)
  try {
    const { stripe } = shop, [waiting] = await shop.visitors(1)
    const refused = async () => { const { status, body } = await shop.submit(waiting); expect(status).toBe(409); return body.closedFlow }
    // Left by Stripe's cancel link: page and place end together, and the answers are still there.
    const left = await shop.order()
    expect(await refused()).toMatchObject({ held: { places: 1 } })
    expect(await shop.leave(left.page)).toMatchObject({ state: 'open', payment: { state: 'cancelled' } })
    expect([stripe.pay(left.page), await shop.places()]).toEqual([false, { counted: 0, held: 0 }])
    // Stripe says that the page expired.
    const expired = await shop.order()
    // Whoever left first comes back while somebody else is paying: they read the same truth.
    expect(await shop.leave(left.page)).toMatchObject({ state: 'closed', closedFlow: { held: { places: 1 } } })
    shop.wait(35)
    expect([stripe.pay(expired.page), await shop.event(expired.page, 'checkout.session.expired'), await shop.places()]).toEqual([false, 'applied', { counted: 0, held: 0 }])
    // Left open, and Stripe's event never comes: the timer asks Stripe after 35 minutes.
    const open = await shop.order()
    for (const minutes of [10, 10, 10]) { shop.wait(minutes); await shop.minute(); expect(await shop.places()).toEqual({ counted: 0, held: 1 }) }
    await shop.minute()
    expect(await shop.states()).toMatchObject({ [open.id]: 'pending' })
    await shop.minute()
    expect([stripe.pay(open.page), await shop.states(), await shop.places()]).toMatchObject([false, { [open.id]: 'cancelled' }, { counted: 0, held: 0 }])
    // Paid in the last second of the page. Stripe's event is ten minutes late, and the place is still theirs.
    const last = await shop.order(), end = stripe.pages.get(last.page)!.expires * 1000
    vi.setSystemTime(end - 1000)
    expect(stripe.pay(last.page)).toBe(true)
    for (let minute = 0; minute < 10; minute++) {
      await shop.minute()
      expect(await shop.places()).toEqual({ counted: 0, held: 1 })
    }
    expect((await shop.view()).message).toBe('A payment for the last place is being confirmed. Try again later.')
    expect((await refused()).held).toEqual({ places: 1, minutes: null })
    expect(await shop.event(last.page)).toBe('applied')
    expect(await shop.flow()).toMatchObject({ status: 'closed', currentLimits: { counted: 1, held: 0 } })
    // Stripe cannot be reached when the page ends: nobody gets the place until the end is certain.
    await shop.publish({ targetCompletedResponses: 2 })
    const unsure = await shop.order()
    stripe.unreachable.add(unsure.page)
    shop.wait(35)
    await shop.minute()
    expect(await shop.places()).toEqual({ counted: 1, held: 1 })
    stripe.unreachable.clear()
    await shop.minute()
    expect(await shop.places()).toEqual({ counted: 1, held: 0 })
  } finally { await shop.close() }
}, 60_000)

contract(['PAY-001', 'RESP-009'], 'a bank payment keeps its place until it is settled, and one person holds one place', async () => {
  const shop = await limited(2, { ach: true })
  try {
    const { stripe } = shop, bank = await shop.order(), card = await shop.order()
    // Both pay in the same instant.
    expect([stripe.pay(bank.page, 'unpaid'), stripe.pay(card.page)]).toEqual([true, true])
    expect(await Promise.all([shop.event(bank.page), shop.event(card.page)])).toEqual(['applied', 'applied'])
    expect(await shop.places()).toEqual({ counted: 1, held: 1 })
    shop.wait(3 * 1440)
    await shop.minute()
    expect(await shop.places()).toEqual({ counted: 1, held: 1 })
    // The bank refuses for good. The place is free, and a late copy of the first message does not take it back.
    expect(await shop.event(bank.page, 'checkout.session.async_payment_failed')).toBe('applied')
    expect(await shop.places()).toEqual({ counted: 1, held: 0 })
    await shop.event(bank.page)
    expect(await shop.places()).toEqual({ counted: 1, held: 0 })
    // A second tab names the checkout this browser still has open. That one ends, and the place moves with the person.
    const tab = await (async () => { const guests = await shop.visitors(2), { body } = await shop.submit(guests[0]); return { page: body.payment.checkoutSessionId as string, second: guests[1] } })()
    expect((await shop.submit(tab.second)).status).toBe(409)
    const moved = await shop.submit({ ...tab.second, openCheckout: tab.page })
    expect(moved.status).toBe(201)
    expect([stripe.pay(tab.page), await shop.places()]).toEqual([false, { counted: 1, held: 1 }])
    // What is already paid is never ended: it stays an order of its own.
    await shop.publish({ targetCompletedResponses: 3 })
    const paid = moved.body.payment.checkoutSessionId as string
    expect(stripe.pay(paid)).toBe(true)
    expect(await shop.event(paid)).toBe('applied')
    const [again] = await shop.visitors(1)
    expect((await shop.submit({ ...again, openCheckout: paid })).status).toBe(201)
    expect(await shop.places()).toEqual({ counted: 2, held: 1 })
  } finally { await shop.close() }
}, 60_000)

contract(['PAY-001', 'RESP-009'], 'nobody empties a form by leaving pages open, and whoever pays never meets that bound', async () => {
  const shop = await limited(4)
  try {
    const { stripe } = shop, opener = { 'CF-Connecting-IP': '198.51.100.7' }
    const many = async () => { const guests = await shop.visitors(4); return Promise.all(guests.map(guest => shop.submit(guest, opener))) }
    const statuses = (replies: Array<{ status: number }>) => replies.map(reply => reply.status).sort()
    expect(statuses(await many())).toEqual([201, 201, 201, 201])
    shop.wait(35)
    await shop.minute()
    expect(await shop.places()).toEqual({ counted: 0, held: 0 })
    // From then on, half of the places left are out of reach for this address, and everybody else can buy them.
    const next = await many()
    expect(statuses(next)).toEqual([201, 201, 429, 429])
    expect(next.find(reply => reply.status === 429)!.body.message).toContain('the last places are kept for others')
    const other = await shop.order()
    expect(stripe.pay(other.page)).toBe(true)
    expect(await shop.event(other.page)).toBe('applied')
    expect(await shop.places()).toEqual({ counted: 1, held: 2 })
    // A day later nothing of it is left.
    shop.wait(1441)
    await shop.minute()
    const db = await shop.runtime.getD1Database('DB')
    expect(await db.prepare("SELECT count(*) AS left FROM public_rate_limit_windows WHERE id LIKE 'hold:%'").first()).toEqual({ left: 0 })
    // An office behind one address buys every place.
    for (let place = 2; place <= 4; place++) {
      const { page } = await shop.order(opener)
      expect(stripe.pay(page)).toBe(true)
      expect(await shop.event(page)).toBe('applied')
    }
    expect(await shop.flow()).toMatchObject({ status: 'closed', currentLimits: { counted: 4, held: 0 } })
  } finally { await shop.close() }
}, 60_000)

contract(['PAY-001', 'PAY-005', 'RESP-009'], 'an order paid without a place reaches the owner at once, and one request refunds it', async () => {
  const shop = await limited(2)
  try {
    const { api, stripe, mail, path } = shop, orders = [await shop.order(), await shop.order()]
    await setPlaces(shop, path, 1)
    // Both paid before anybody could end a page.
    for (const { page } of orders) expect(stripe.pay(page)).toBe(true)
    expect(await Promise.all(orders.map(({ page }) => shop.event(page)))).toEqual(['applied', 'applied'])
    await expect.poll(() => mail.length, { timeout: 5000 }).toBe(1)
    expect(mail[0]).toMatchObject({ to: shop.email, subject: expect.stringContaining('paid without a place on Workshop'), text: expect.stringContaining('Nothing was refunded.') })
    expect(mail[0].text).toContain('https://forms.example.test/app/payments')
    expect(JSON.stringify(mail)).not.toContain('Please pause my order')
    const homeless = async () => (await api('/api/app/payments')).payments.filter((row: { withoutPlace: boolean }) => row.withoutPlace)
    const [row, ...more] = await homeless()
    expect([row.flowTitle, more, stripe.refunds]).toEqual(['Workshop', [], []])
    expect(await api('/api/app/answer-alerts')).toMatchObject({ items: [{ ruleId: 'places', ruleName: 'Paid without a place', status: 'sent' }] })
    await shop.minute()
    await api('/api/app/payments/' + row.responseId + '/refund', { amount: row.total ?? row.amount, confirm: true })
    expect([await homeless(), stripe.refunds.length, mail.length, await shop.places()]).toEqual([[], 1, 1, { counted: 1, held: 0 }])
  } finally { await shop.close() }
}, 60_000)

contract(['PAY-001', 'RESP-016', 'RESP-018'], 'a paid order that waits for review reaches the owner every day until somebody decides', async () => {
  const shop = await limited(3)
  try {
    const { api, stripe, mail, path } = shop, day = async () => { shop.wait(1439); await shop.minute() }
    const held = async (paid = true) => {
      const [guest] = await shop.visitors(1), { status, body } = await shop.submit({ ...guest, honeypot: 'filled in by a browser' })
      expect([status, body.disposition]).toEqual([201, 'quarantined'])
      if (paid) { expect(stripe.pay(body.payment.checkoutSessionId)).toBe(true); expect(await shop.event(body.payment.checkoutSessionId)).toBe('applied') }
      return body.responseId as string
    }
    const first = await held()
    await shop.minute()
    const notice = { to: shop.email, subject: expect.stringContaining('paid, but held for review on Workshop'), text: expect.stringContaining(`https://forms.example.test${path.replace('/api', '')}/results`) }
    expect(mail).toEqual([expect.objectContaining(notice)])
    expect(JSON.stringify(mail)).not.toContain('Please pause my order')
    // A second one is not named while the first waits: the owner finds both on the same page.
    const second = await held()
    await shop.minute()
    expect(mail).toHaveLength(1)
    await day()
    expect(mail).toHaveLength(2)
    // One is released, so nobody has been told about the other.
    await api(`/api/app/responses/${first}/release`, undefined, 'POST')
    await shop.minute()
    expect(mail).toEqual([expect.objectContaining(notice), expect.objectContaining(notice), expect.objectContaining(notice)])
    expect(await shop.places()).toEqual({ counted: 1, held: 1 })
    // In Pencil, the alert about the released order no longer asks for anything.
    const alerts = (await api('/api/app/answer-alerts')).items as { waits: boolean }[]
    expect(alerts.map(({ waits }) => waits).sort()).toEqual([false, false, true])
    await api(`/api/app/responses/${second}/quarantine`, undefined, 'DELETE')
    // Somebody held back who has not paid is not worth an email.
    await held(false)
    await day()
    await day()
    expect(mail).toHaveLength(3)
    // Refunded without a release is a decision too: its alert asks for nothing, and the next order is named at once.
    const third = await held()
    await shop.minute()
    const fourth = await held()
    await shop.minute()
    expect(mail).toHaveLength(4)
    await api(`/api/app/payments/${third}/refund`, { amount: 1900, confirm: true })
    await shop.minute()
    expect(mail).toHaveLength(5)
    const waiting = async () => (await api('/api/app/answer-alerts')).items.filter((item: { waits: boolean }) => item.waits).length
    expect(await waiting()).toBe(1)
    // An email that is still to go out does not reach somebody who is no longer an owner.
    const db = await shop.runtime.getD1Database('DB')
    await db.batch([
      db.prepare("INSERT INTO oa_operators VALUES('next_owner','next@company.example','Next owner','owner','active',1,?)").bind(Date.now()),
      db.prepare("UPDATE oa_operators SET role='member' WHERE id!='next_owner'"),
      db.prepare("UPDATE answer_alert_deliveries SET status='pending' WHERE response_id=?").bind(fourth),
    ])
    await shop.minute()
    expect(mail).toHaveLength(5)
  } finally { await shop.close() }
}, 60_000)

contract(['PAY-001', 'PAY-005', 'RESP-009'], 'a last place stays held for days while Stripe is silent, and Stripe or the owner decides about it', async () => {
  const shop = await limited(1)
  try {
    const { api, door, stripe, mail, path } = shop, places = 'pencil.flows.open_places', settle = 'pencil.flows.settle_place'
    const agent = async (tool: string, args: object, scope: string) => door.tool(tool, args, { token: await accessToken(door, { scope }) })
    const open = async () => (await agent(places, {}, 'pencil.places.read')).result.structuredContent.places
    const decide = async (decision: string, more: object = {}, rows = open()) => { const [{ order, revision }] = await rows
      return agent(settle, { order, decision, expected_revision: revision, idempotency_key: randomUUID(), ...more }, 'pencil.places.write') }
    const [rival] = await shop.visitors(1), days = async (count: number) => { for (let day = 0; day < count; day++) { shop.wait(1439); await shop.minute() } }
    // Paid in time, but Stripe's signed message never comes. Nobody else gets the place, on whatever day.
    const first = await shop.order()
    shop.wait(20)
    expect(stripe.pay(first.page)).toBe(true)
    shop.wait(18)
    await shop.minute()
    expect(await open()).toEqual([])
    await days(4)
    expect(await shop.flow()).toMatchObject({ status: 'open', currentLimits: { counted: 0, held: 1, unconfirmed: 1 } })
    expect((await shop.submit(rival)).body.message).toBe('A payment for the last place is being confirmed. Try again later.')
    // The owner reads about it every day until it is settled, also when the first email went unnoticed.
    const unrecorded = { to: shop.email, subject: expect.stringContaining('paid, but not recorded on Workshop') }
    expect(mail.map(({ to, subject }) => ({ to, subject }))).toEqual([unrecorded, unrecorded, unrecorded, unrecorded])
    expect(await open()).toMatchObject([{ order: first.id, question: 'unconfirmed', place: 'held', stripe: 'paid', amountCents: 1900 }])
    // Every answer with times names the zone in which the owner sees them.
    const flowId = path.split('/').at(-1), { timeZone } = await api('/api/app/workspace')
    for (const [tool, args, scope] of [[places, {}, 'pencil.places.read'], ['pencil.flows.buyer_orders', { email: 'nobody@buyer.example' }, 'pencil.orders.find'],
      ['pencil.flows.list', {}, 'pencil.flows.read'], ['pencil.flows.read', { flowId }, 'pencil.flows.read'], ['pencil.flows.history', { flowId }, 'pencil.flows.read']] as const) {
      expect((await agent(tool, args, scope)).result.structuredContent, tool).toMatchObject({ timeZone })
    }
    // An earlier payment grant neither lists nor decides.
    expect((await agent(places, {}, 'pencil.payments.read pencil.orders.find pencil.refunds.write')).status).toBe(403)
    // Only the whole record of this very payment counts. Whatever is open, unread or different leaves order and place as they are.
    const page = stripe.pages.get(first.page)!, back = { id: 're_open', charge: 'ch_pi_' + first.page, payment_intent: 'pi_' + first.page, amount: 1900, currency: 'usd', status: 'pending', created: 1 }
    for (const odd of [{ session: { metadata: { pencil_response: first.id, pencil_attempt: '2' } } }, { charge: { currency: 'eur' } }, { charge: { amount_captured: 1800 } }, { charge: { disputed: true } }, { refunds: [back] }]) {
      page.odd = odd
      expect((await decide('ask_stripe')).result.structuredContent, JSON.stringify(odd)).toMatchObject({ outcome: 'check_stripe' })
    }
    page.odd = undefined
    stripe.unreachable.add('refunds')
    expect((await decide('offer_again', { reason: 'Seen in Stripe.' })).result.isError).toBe(true)
    stripe.unreachable.clear()
    expect(await shop.places()).toEqual({ counted: 0, held: 1 })
    expect(await shop.states()).toMatchObject({ [first.id]: 'pending' })
    // Asking can record money, so it waits for the same yes as a refund.
    const unasked = await open()
    await door.adopt(heldPolicy())
    const wanted = await decide('ask_stripe', {}, unasked)
    expect(await shop.places()).toEqual({ counted: 0, held: 1 })
    expect((await door.decideApproval(wanted)).body.approval.state).toBe('executed')
    await door.adopt(autonomousPolicy())
    expect(await shop.flow()).toMatchObject({ status: 'closed', currentLimits: { counted: 1, held: 0, unconfirmed: 0 } })
    expect([await open(), await shop.event(first.page), stripe.refunds]).toEqual([[], 'unchanged', []])
    // Stripe cannot be reached at all. The place waits, and the owner's yes gives it to somebody else.
    await shop.publish({ targetCompletedResponses: 2 })
    const second = await shop.order()
    expect(stripe.pay(second.page)).toBe(true)
    stripe.unreachable.add(second.page)
    await days(4)
    expect(await open()).toMatchObject([{ order: second.id, place: 'held', stripe: 'no_answer' }])
    expect((await decide('ask_stripe')).result.structuredContent).toMatchObject({ outcome: 'unanswered' })
    const silent = expect.stringContaining('payment not confirmed on Workshop')
    expect(mail.slice(4).map(({ subject }) => subject)).toEqual([silent, silent, silent, silent])
    const waiting = await open()
    await door.adopt(heldPolicy())
    const asked = await decide('offer_again', { reason: 'The owner saw no payment in Stripe.' }, waiting)
    expect(await shop.places()).toEqual({ counted: 1, held: 1 })
    expect((await door.decideApproval(asked)).body.approval.state).toBe('executed')
    await door.adopt(autonomousPolicy())
    expect(await shop.places()).toEqual({ counted: 1, held: 0 })
    // Decided, so nobody is asked about it any more.
    await days(2)
    expect(mail).toHaveLength(8)
    const third = await shop.order()
    expect(stripe.pay(third.page)).toBe(true)
    expect(await shop.event(third.page)).toBe('applied')
    // The first of them did pay. The order counts, the one whose place was offered again has none, and one request refunds it.
    stripe.unreachable.clear()
    expect(await shop.event(second.page)).toBe('applied')
    const [late] = await open()
    expect(late).toMatchObject({ order: second.id, question: 'paid_without_place', place: 'none' })
    const seen = async (page: string) => (await shop.send(shop.base + '/payments/return', { outcome: 'success', token: new URL(stripe.pages.get(page)!.form.get('success_url')!).searchParams.get('payment-key') })).body
    expect([await seen(second.page), await seen(third.page)]).toMatchObject([{ state: 'unconfirmed', withoutPlace: true, canEnd: false }, { state: 'completed' }])
    expect((await agent('pencil.flows.refund_order', { order: late.order, amountCents: 1900, reason: 'No place left.', expected_revision: late.revision, idempotency_key: randomUUID() }, 'pencil.refunds.write'))
      .result.structuredContent).toMatchObject({ status: 'succeeded' })
    expect([await open(), await shop.places(), stripe.refunds.length]).toEqual([[], { counted: 2, held: 0 }, 1])
    expect((await api(path + '/draft')).flow.status).toBe('closed')
    // What Stripe reports about a fourth order does not match it, so its payment can never be recorded. All of the money
    // went back and the owner offered the place again: decided, so no more email.
    await shop.publish({ targetCompletedResponses: 3 })
    const fourth = await shop.order(), { form } = stripe.pages.get(fourth.page)!
    expect(stripe.pay(fourth.page)).toBe(true)
    form.set('line_items[0][quantity]', '2')
    expect(await shop.event(fourth.page)).toBe('amount-mismatch')
    form.set('line_items[0][quantity]', '1')
    const before = mail.length
    await days(2)
    expect(mail.slice(before).map(({ subject }) => subject)).toEqual([silent, silent])
    stripe.refunds.push({ intent: 'pi_' + fourth.page, amount: 1900 })
    expect((await decide('offer_again', { reason: 'Refunded in Stripe.' })).result.structuredContent).toMatchObject({ outcome: 'offered' })
    await days(2)
    expect(mail).toHaveLength(before + 2)
  } finally { await shop.close() }
}, 60_000)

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
    await api(path + '/publish', { expectedVersion: flow.draftVersion, targetCompletedResponses: 20 })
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
    whileCreating = async () => { await setPlaces(worker, path, 2); sold = await pay(last, sale) }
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
    await setPlaces(worker, path, 20)
    const [inTime, beaten, erased, newcomer] = await Promise.all(paying.map(guest => api(base + '/responses', guest)))
    await setPlaces(worker, path, 4)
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
    await setPlaces(worker, shop.path, 3)
    const [mia, aria] = await placeOrders(api, door.request, shop, [{ email: 'mia@buyer.example', seats: 1, paid: false }, { email: 'aria@buyer.example', seats: 1, paid: false }])
    await setPlaces(worker, shop.path, 2)
    await payOrder(door.request, shop, aria)
    // The list of forms says why it is closed.
    const listed = async () => (await api('/api/app/dashboard')).find((form: { id: string }) => form.id === shop.flowId)
    const closed = await listed()
    expect(closed).toMatchObject({ status: 'closed', closedAtLimit: true, closedItselfAt: closed.lastActivityAt, changedSinceClosing: false })
    // A later change to the draft does not hide when and how it closed.
    const { flow: { draftVersion }, steps: [question] } = await api(shop.path + '/draft')
    await api(shop.path + '/draft', { stepId: question.id, prompt: question.prompt, required: question.required, nextStepId: question.nextStepId, helperText: 'For your receipt.', expectedVersion: draftVersion }, 'PUT')
    expect(await listed()).toMatchObject({ closedItselfAt: closed.closedItselfAt, changedSinceClosing: true })
    // A privacy request asks Stripe to end an open checkout, and is done even when Stripe refuses.
    const ending = `/v1/checkout/sessions/cs_test_${mia.order}_1/expire`, before = asked.filter(path => path === ending).length
    expect(await api('/api/app/privacy/erase', { identifier: 'mia@buyer.example', confirm: true })).toMatchObject({ completed: true, counts: { responses: 1 } })
    expect(asked.filter(path => path === ending)).toHaveLength(before + 1)
    // The whole amount back gives the place back.
    expect((await door.personRequest(shop.path + '/reopen', { method: 'POST', body: '{}' })).status).toBe(400)
    await api('/api/app/payments/' + first.order + '/refund', { amount: 4800, confirm: true })
    await api(shop.path + '/reopen', {})
    expect(await listed()).toMatchObject({ status: 'open', closedAtLimit: false, closedItselfAt: null })
    // Noah had the form open when it was published again. His place is the last one of the form, whichever publication he saw.
    const noah = placeOrders(api, door.request, shop, [{ email: 'noah@buyer.example', seats: 1 }])
    await new Promise(resolve => setTimeout(resolve, 1000))
    await api(shop.path + '/publish', { expectedVersion: (await flow()).draftVersion })
    expect((await flow()).currentLimits).toMatchObject({ targetCompletedResponses: 2, counted: 1 })
    await noah
    expect(await flow()).toMatchObject({ status: 'closed', currentLimits: { targetCompletedResponses: 2, deadlineAt: null, counted: 2 } })
    // An agent reads the places that are paid with the owner's payment read, and the limits themselves without it.
    const seen = async (scope: string) => (await door.tool('pencil.flows.read', { flowId: shop.flowId }, { token: await accessToken(door, { scope }) })).result.structuredContent.flow.currentLimits
    expect(await seen('pencil.flows.read pencil.payments.read')).toEqual({ targetCompletedResponses: 2, deadlineAt: null, counted: 2, held: 0, unconfirmed: 0 })
    expect(await seen('pencil.flows.read')).toEqual({ targetCompletedResponses: 2, deadlineAt: null, counted: null, held: null, unconfirmed: null })
    // Omar sends his answers and pays only after the next publication: an open checkout holds a place, and takes it only then. A part refund keeps it.
    await api(shop.path + '/publish', { expectedVersion: (await flow()).draftVersion, targetCompletedResponses: 5 })
    const [omar] = await placeOrders(api, door.request, shop, [{ email: 'omar@buyer.example', seats: 1, paid: false }])
    await api(shop.path + '/publish', { expectedVersion: (await flow()).draftVersion })
    expect((await flow()).currentLimits).toMatchObject({ targetCompletedResponses: 5, counted: 2, held: 1 })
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
