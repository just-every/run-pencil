import { env, type D1Migration } from 'cloudflare:test'
import { expect } from 'vitest'
import { deliver, stripe, stripeEvent } from './payment-fixture'

declare const __PENCIL_CORE_MIGRATIONS__: D1Migration[]
type Door = {
  /** The signed-in owner's request to an application route. */
  call: (path: string, data?: unknown, options?: { method?: string }) => Promise<Response>
  /** A respondent pays $40 through Checkout and the signed event marks it paid. */
  pay: () => Promise<{ responseId: string; intent: string; charge: string }>
}
const hour = 3600
const posts = async (intent: string) => (await stripe.state()).requests.filter(row => row.method === 'POST' && row.path === '/v1/refunds' && row.form.payment_intent === intent)

/** PAY-005: an unconfirmed refund recovers through the owner's refund route and the Stripe webhook route, with
 * loopback Stripe as the only provider. Each case ends with Pencil's ledger equal to Stripe's succeeded refunds.
 * A request Stripe has not answered stays reserved until Stripe reports on that request, and no retry sends a
 * second refund. Storage is touched only to stand for what no route can do: Pencil 0.7.3 leaving a reservation,
 * and time passing. */
export async function refundRecovery(door: Door) {
  const record: Record<string, unknown> = {}, payments: Array<{ responseId: string; totals: () => Promise<{ pencil: number; stripe: number }> }> = []
  const payment = async () => {
    const paid = await door.pay(), { responseId, intent, charge } = paid
    const refunds = async () => (await stripe.state()).refunds.filter(row => row.payment_intent === intent)
    const ledger = async () => {
      const row = (await (await door.call('/api/app/payments')).json() as { payments: Array<{ responseId: string; state: string; refundedAmount: number }> }).payments.find(row => row.responseId === responseId)!
      return { state: row.state, refunded: row.refundedAmount }
    }
    const refund = async (amount: number) => {
      const before = (await posts(intent)).length, response = await door.call(`/api/app/payments/${responseId}/refund`, { amount, confirm: true })
      const sent = (await posts(intent)).slice(before)
      return { status: response.status, message: (await response.json() as { message: string }).message, posts: sent.length, keys: sent.map(row => row.idempotencyKey) }
    }
    /** Pencil's refunded amount, Stripe's succeeded total and how many refunds Stripe holds. */
    const totals = async () => {
      const rows = await refunds()
      return { pencil: (await ledger()).refunded, stripe: rows.filter(row => row.status === 'succeeded').reduce((sum, row) => sum + row.amount, 0), stripeRefunds: rows.length }
    }
    const chargeRefunded = async (request?: { id: string; idempotency_key: string }) => stripeEvent('charge.refunded', {
      id: charge, object: 'charge', payment_intent: intent,
      amount_refunded: (await refunds()).filter(row => row.status === 'pending' || row.status === 'succeeded').reduce((sum, row) => sum + row.amount, 0),
    }, { request })
    /** The reservation Pencil 0.7.3 held when the upgrade ran, carried forward by migration 0081's own statement. */
    const reservedBeforeUpgrade = async (amount: number) => {
      const carry = __PENCIL_CORE_MIGRATIONS__.find(row => row.name.startsWith('0081_'))!.queries.find(query => query.includes('INSERT INTO payment_refund_attempts'))!
      await env.DB.prepare('UPDATE response_payments SET refund_requested=? WHERE response_id=?').bind(amount, responseId).run()
      await env.DB.prepare(`${carry.trim().replace(/;$/, '')} AND response_id = ?`).bind(responseId).run()
      const key = `pencil-refund:${responseId}:${amount}`
      expect(await env.DB.prepare("SELECT id FROM payment_refund_attempts WHERE response_id=? AND status='pending'").bind(responseId).first()).toEqual({ id: key })
      return key
    }
    /** Time passes for the unconfirmed request: both since it was reserved and since it was last sent. */
    const passes = (seconds: number) => env.DB.prepare("UPDATE payment_refund_attempts SET created_at=created_at-?, sent_at=sent_at-? WHERE response_id=? AND status='pending'").bind(seconds, seconds, responseId).run()
    const lost = async (mode: 'drop' | 'drop-after-create' | 'server-error' | 'server-error-cached' | 'rate-limited', amount: number) => {
      await stripe.setRefundMode(intent, mode)
      try { return await refund(amount) } finally { await stripe.setRefundMode(intent, 'succeeded') }
    }
    /** Each further request for this payment is refused without reaching Stripe's refund API, whatever the amount. */
    const held = async (amounts: number[]) => {
      let last!: Awaited<ReturnType<typeof refund>>
      for (const amount of amounts) {
        last = await refund(amount)
        expect(last).toMatchObject({ status: 400, posts: 0, message: expect.stringContaining('will not send another refund') })
      }
      return last
    }
    payments.push({ responseId, totals })
    return { ...paid, refunds, refund, totals, ledger, chargeRefunded, reservedBeforeUpgrade, passes, lost, held }
  }
  const settled = (pencil: number, stripeRefunds: number) => ({ pencil, stripe: pencil, stripeRefunds })
  const minute = 60, year = 365 * 24 * hour

  // P1: a 0.7.3 request was in flight at the upgrade and Stripe completed it. The endpoint keeps 0.7.3's
  // subscription, so only charge.refunded and refund.updated arrive. The charge event names the old request,
  // and the refund made with that event becomes the request's own.
  {
    const p = await payment(), key = await p.reservedBeforeUpgrade(1000)
    const old = await stripe.refundOutsidePencil(p.intent, 1000, key)
    const before = await p.held([500])
    const charge = await p.chargeRefunded({ id: 'req_test_1', idempotency_key: key })
    expect(await deliver(charge)).toMatchObject({ status: 200, outcome: 'applied' })
    expect(await deliver(charge)).toMatchObject({ status: 200, outcome: 'duplicate' })
    expect(await deliver(await stripeEvent('refund.updated', old))).toMatchObject({ status: 200 })
    expect(await p.totals()).toEqual(settled(1000, 1))
    const next = await p.refund(500)
    expect(next).toMatchObject({ status: 200, posts: 1 })
    await stripe.refundOutsidePencil(p.intent, 700)
    expect(await deliver(await p.chargeRefunded())).toMatchObject({ status: 200, outcome: 'applied' })
    // A later subscription can still deliver the creation event that names the old request.
    expect(await deliver(await stripeEvent('refund.created', old, { request: { id: 'req_test_1', idempotency_key: key } }))).toMatchObject({ status: 200 })
    expect(await p.totals()).toEqual(settled(2200, 3))
    expect(await p.ledger()).toMatchObject({ state: 'partially_refunded' })
    record.legacy_named_by_charge = { before, next, totals: await p.totals() }
  }
  // The same completed 0.7.3 refund with no event naming its request. Stripe's total is booked at once. The
  // reservation stays, however long ago the upgrade was, because a refund of the same amount is not proof of
  // which request made it. The creation event, once delivered, names the request and releases it.
  {
    const p = await payment(), key = await p.reservedBeforeUpgrade(1000)
    const old = await stripe.refundOutsidePencil(p.intent, 1000, key)
    expect(await deliver(await p.chargeRefunded())).toMatchObject({ status: 200, outcome: 'applied' })
    expect(await p.totals()).toEqual(settled(1000, 1))
    await p.held([500])
    await p.passes(year)
    expect(await deliver(await p.chargeRefunded())).toMatchObject({ status: 200 })
    const held = await p.held([500, 1000])
    expect(held.message).toContain(key)
    expect(await deliver(await stripeEvent('refund.created', old, { request: { id: 'req_test_2', idempotency_key: key } }))).toMatchObject({ status: 200, outcome: 'applied' })
    expect(await p.totals()).toEqual(settled(1000, 1))
    const next = await p.refund(500)
    expect(next).toMatchObject({ status: 200, posts: 1 })
    expect(await p.totals()).toEqual(settled(1500, 2))
    record.legacy_unnamed = { held, next, totals: await p.totals() }
  }
  // P2: the refund 0.7.3 requested had already failed at Stripe. A failed refund of that amount with no event
  // naming the request releases nothing. The creation event names it; the request then has a failed refund of
  // its own, and the owner's retry issues exactly one new refund under a new key.
  {
    const p = await payment(), key = await p.reservedBeforeUpgrade(1000)
    await stripe.setRefundMode(p.intent, 'failed')
    const failed = await stripe.refundOutsidePencil(p.intent, 1000, key)
    await stripe.setRefundMode(p.intent, 'succeeded')
    expect(failed.status).toBe('failed')
    await p.held([1000])
    // Stripe redelivers the failure. It is a status change, so it carries no request key.
    expect(await deliver(await stripeEvent('refund.updated', failed))).toMatchObject({ status: 200 })
    expect(await deliver(await stripeEvent('refund.failed', failed))).toMatchObject({ status: 200 })
    await p.passes(year)
    const held = await p.held([1000])
    const created = await stripeEvent('refund.created', failed, { request: { id: 'req_test_3', idempotency_key: key } })
    expect(await deliver(created)).toMatchObject({ status: 200, outcome: 'applied' })
    expect(await deliver(created)).toMatchObject({ status: 200, outcome: 'duplicate' })
    const retry = await p.refund(1000)
    expect(retry).toMatchObject({ status: 200, posts: 1 })
    expect(retry.keys).not.toContain(key)
    expect(await p.totals()).toEqual(settled(1000, 2))
    record.legacy_failed = { held, retry, totals: await p.totals() }
  }
  // A 0.7.3 request with nothing at Stripe. A year of retries sends nothing. Stripe then completes the old
  // request, and its charge event books that one refund: $10 was asked for once and $10 went back.
  {
    const p = await payment(), key = await p.reservedBeforeUpgrade(1000)
    await p.held([1000])
    await p.passes(2 * hour)
    await p.held([1000, 1000])
    await p.passes(year)
    const held = await p.held([1000, 500])
    expect(await p.totals()).toEqual(settled(0, 0))
    await stripe.refundOutsidePencil(p.intent, 1000, key)
    expect(await deliver(await p.chargeRefunded({ id: 'req_test_4', idempotency_key: key }))).toMatchObject({ status: 200, outcome: 'applied' })
    expect(await p.totals()).toEqual(settled(1000, 1))
    record.legacy_silent_then_late = { held, totals: await p.totals() }
  }
  // A charge event naming a 0.7.3 request binds only the refund made with that event. With the list not yet
  // showing it, or showing only a same-amount refund from another day, the event is refused for redelivery.
  {
    const p = await payment(), key = await p.reservedBeforeUpgrade(1000)
    await stripe.setRefundMode(p.intent, 'failed')
    const earlier = await stripe.refundOutsidePencil(p.intent, 1000)
    await stripe.setRefundMode(p.intent, 'succeeded')
    await stripe.backdateRefund(earlier.id, 24 * hour)
    const named = { id: 'req_test_5', idempotency_key: key }
    expect(await deliver(await p.chargeRefunded(named))).toMatchObject({ status: 400, outcome: 'refund-list-stale' })
    await p.held([1000])
    await stripe.refundOutsidePencil(p.intent, 1000, key)
    await stripe.setRefundList(p.intent, { mode: 'stale' })
    expect(await deliver(await p.chargeRefunded(named))).toMatchObject({ status: 400, outcome: 'refund-list-stale' })
    await stripe.setRefundList(p.intent, { mode: 'ok' })
    expect(await deliver(await p.chargeRefunded(named))).toMatchObject({ status: 200, outcome: 'applied' })
    expect(await p.totals()).toEqual(settled(1000, 2))
    expect(await p.refund(500)).toMatchObject({ status: 200, posts: 1 })
    record.legacy_named_among_others = { totals: await p.totals() }
  }
  // P3: Stripe created and completed the refund and the response was lost. The owner's retry of the same
  // amount finds that refund and issues nothing.
  {
    const p = await payment(), first = await p.lost('drop-after-create', 1000)
    expect(first).toMatchObject({ status: 400, posts: 1 })
    expect(await p.totals()).toEqual({ pencil: 0, stripe: 1000, stripeRefunds: 1 })
    const retry = await p.refund(1000)
    expect(retry).toMatchObject({ status: 200, posts: 0, message: expect.stringContaining('No second refund') })
    expect(await p.totals()).toEqual(settled(1000, 1))
    record.lost_response = { first, retry, totals: await p.totals() }
  }
  // P3 on 0.7.3's subscription: charge.refunded alone settles the reservation from the refund list.
  {
    const p = await payment(), first = await p.lost('drop-after-create', 1000)
    const charge = await p.chargeRefunded({ id: 'req_test_6', idempotency_key: first.keys[0]! })
    expect(await deliver(charge)).toMatchObject({ status: 200, outcome: 'applied' })
    expect(await deliver(charge)).toMatchObject({ status: 200, outcome: 'duplicate' })
    expect(await p.totals()).toEqual(settled(1000, 1))
    const next = await p.refund(500)
    expect(next).toMatchObject({ status: 200, posts: 1 })
    expect(await p.totals()).toEqual(settled(1500, 2))
    record.lost_response_old_subscription = { next, totals: await p.totals() }
  }
  // P3 with a different amount: the completed refund is booked and the new amount waits for a deliberate request.
  {
    const p = await payment()
    await p.lost('drop-after-create', 1000)
    const told = await p.refund(500)
    expect(told).toMatchObject({ status: 400, posts: 0, message: expect.stringContaining('No new refund was issued') })
    expect(await p.totals()).toEqual(settled(1000, 1))
    expect(await p.refund(500)).toMatchObject({ status: 200, posts: 1 })
    expect(await p.totals()).toEqual(settled(1500, 2))
    record.lost_response_other_amount = { told, totals: await p.totals() }
  }
  // P3 where Stripe's list does not show the refund yet. Inside the key's window the same key goes out again
  // and Stripe answers with the refund it already made.
  {
    const p = await payment(), first = await p.lost('drop-after-create', 1000)
    await stripe.setRefundList(p.intent, { mode: 'stale' })
    await p.passes(minute)
    const retry = await p.refund(1000)
    await stripe.setRefundList(p.intent, { mode: 'ok' })
    expect(retry).toMatchObject({ status: 200, posts: 1, keys: first.keys })
    expect(await p.totals()).toEqual(settled(1000, 1))
    record.stale_list_inside_window = { retry, totals: await p.totals() }
  }
  // The same stale list a day later, after Stripe has dropped the key. A repeated key would now make a second
  // refund, so nothing is sent and nothing is released. Once the list shows the refund it is found by its key.
  {
    const p = await payment()
    await p.lost('drop-after-create', 1000)
    await p.passes(25 * hour)
    await stripe.expireRefundKeys(p.intent)
    await stripe.setRefundList(p.intent, { mode: 'stale' })
    const held = await p.held([1000, 1000, 500])
    await stripe.setRefundList(p.intent, { mode: 'ok' })
    const retry = await p.refund(1000)
    expect(retry).toMatchObject({ status: 200, posts: 0, message: expect.stringContaining('No second refund') })
    expect(await p.totals()).toEqual(settled(1000, 1))
    record.stale_list_after_key_expiry = { held, retry, totals: await p.totals() }
  }
  // P4: Stripe never ran the request (503, 429 or no connection). A different amount is refused while the
  // outcome is open, and so is a second send while the first could still be in flight. A minute later the same
  // amount repeats the same key and Stripe makes one refund.
  for (const mode of ['server-error', 'rate-limited', 'drop'] as const) {
    const p = await payment(), first = await p.lost(mode, 1000)
    expect(first).toMatchObject({ status: 400, posts: 1, message: expect.stringContaining('stays reserved') })
    expect(await p.totals()).toEqual(settled(0, 0))
    const other = await p.refund(500)
    expect(other).toMatchObject({ status: 400, posts: 0, message: expect.stringContaining('will not start another refund') })
    const early = await p.refund(1000)
    expect(early).toMatchObject({ status: 400, posts: 0, message: expect.stringContaining('moments ago') })
    await p.passes(minute)
    const retry = await p.refund(1000)
    expect(retry).toMatchObject({ status: 200, posts: 1, keys: first.keys })
    expect(await p.totals()).toEqual(settled(1000, 1))
    record[`never_ran_${mode}`] = { first, other, early, retry, totals: await p.totals() }
  }
  // Stripe failed inside the request and keeps that 500 for the key. Stripe calls this outcome indeterminate.
  // Every repeat inside the window gets the same 500. After the window nothing more is sent: neither a day nor
  // a year nor an empty refund list releases the amount, and a Dashboard refund is booked beside it.
  {
    const p = await payment(), first = await p.lost('server-error-cached', 1000)
    await p.passes(minute)
    const again = await p.refund(1000)
    expect(again).toMatchObject({ status: 400, posts: 1, keys: first.keys })
    expect(await p.totals()).toEqual(settled(0, 0))
    await p.passes(25 * hour)
    await stripe.expireRefundKeys(p.intent)
    await stripe.refundOutsidePencil(p.intent, 300)
    expect(await deliver(await p.chargeRefunded())).toMatchObject({ status: 200, outcome: 'applied' })
    expect(await p.totals()).toEqual(settled(300, 1))
    const held = await p.held([1000, 1000, 500])
    expect(held.message).toContain(first.keys[0])
    await p.passes(year)
    await p.held([1000])
    expect(await p.totals()).toEqual(settled(300, 1))
    // Stripe's incident recovery then creates the refund for that request. Its event carries the request's key.
    // The ledger shows the one $10 refund the owner asked for, and the payment can be refunded again.
    const late = await stripe.refundOutsidePencil(p.intent, 1000, undefined, { pencil_refund_attempt: first.keys[0]! })
    expect(await deliver(await stripeEvent('refund.created', late))).toMatchObject({ status: 200, outcome: 'applied' })
    expect(await p.totals()).toEqual(settled(1300, 2))
    const next = await p.refund(500)
    expect(next).toMatchObject({ status: 200, posts: 1 })
    expect(await p.totals()).toEqual(settled(1800, 3))
    record.cached_500_then_late_success = { first, again, held, intent: { asked: 1000, returnedByStripe: late.amount, refundsCarryingItsKey: (await p.refunds()).filter(row => row.metadata.pencil_refund_attempt === first.keys[0]).length }, next, totals: await p.totals() }
  }
  // The same late success with no event delivered: the owner's next request reads it from Stripe's list.
  {
    const p = await payment(), first = await p.lost('server-error-cached', 1000)
    await p.passes(25 * hour)
    await stripe.expireRefundKeys(p.intent)
    await p.held([1000])
    await stripe.refundOutsidePencil(p.intent, 1000, undefined, { pencil_refund_attempt: first.keys[0]! })
    const retry = await p.refund(1000)
    expect(retry).toMatchObject({ status: 200, posts: 0, message: expect.stringContaining('No second refund') })
    expect(await p.totals()).toEqual(settled(1000, 1))
    record.cached_500_late_success_from_list = { retry, totals: await p.totals() }
  }
  // Stripe never answers for the request. The amount stays reserved for good. The owner refunds in the Stripe
  // Dashboard, and Pencil books that refund from Stripe while still sending nothing itself.
  {
    const p = await payment(), first = await p.lost('drop', 1000)
    await p.passes(25 * hour)
    await stripe.expireRefundKeys(p.intent)
    const held = await p.held([1000, 1000])
    expect(held.message).toContain('issue it in the Stripe Dashboard')
    await stripe.refundOutsidePencil(p.intent, 1000)
    expect(await deliver(await p.chargeRefunded())).toMatchObject({ status: 200, outcome: 'applied' })
    await p.passes(year)
    await p.held([1000, 500])
    expect(await p.totals()).toEqual(settled(1000, 1))
    expect((await p.refunds()).some(row => row.metadata.pencil_refund_attempt === first.keys[0])).toBe(false)
    record.never_answered_dashboard_refund = { held, totals: await p.totals() }
  }
  // Stripe's refusal of a first request is an outcome: no money moved and the next request is a new one. A
  // refusal of a repeated request is not, because it cannot speak for the first send. That amount stays reserved
  // and the same key completes the refund once Stripe accepts it.
  {
    const p = await payment()
    await stripe.refundOutsidePencil(p.intent, 3500)
    const refused = await p.refund(1000)
    expect(refused).toMatchObject({ status: 400, posts: 1, message: expect.stringContaining('rejected') })
    expect(await deliver(await p.chargeRefunded())).toMatchObject({ status: 200, outcome: 'applied' })
    const next = await p.refund(500)
    expect(next).toMatchObject({ status: 200, posts: 1 })
    expect(next.keys).not.toEqual(refused.keys)
    expect(await p.totals()).toEqual(settled(4000, 2))

    const q = await payment(), first = await q.lost('drop', 1000)
    const outside = await stripe.refundOutsidePencil(q.intent, 3500)
    await q.passes(minute)
    const repeated = await q.refund(1000)
    expect(repeated).toMatchObject({ status: 400, posts: 1, keys: first.keys, message: expect.stringContaining('stays reserved') })
    expect(await q.refund(500)).toMatchObject({ status: 400, posts: 0 })
    expect(await q.totals()).toEqual(settled(3500, 1))
    expect(await deliver(await stripeEvent('refund.updated', await stripe.settleRefund(outside.id, 'failed')))).toMatchObject({ status: 200, outcome: 'applied' })
    await q.passes(minute)
    const completed = await q.refund(1000)
    expect(completed).toMatchObject({ status: 200, posts: 1, keys: first.keys })
    expect(await q.totals()).toEqual(settled(1000, 2))
    record.refused_by_stripe = { refused, next, repeated, completed, totals: [await p.totals(), await q.totals()] }
  }
  // Two requests at once. Two first requests reserve once. Two retries send the key once. A retry that reaches
  // Stripe while the original is still running there shares its key. After the window two retries send nothing.
  {
    const p = await payment(), both = await Promise.all([p.refund(1000), p.refund(1000)])
    expect(both.map(row => row.status)).toContain(200)
    expect(await posts(p.intent)).toHaveLength(1)
    expect(await p.totals()).toEqual(settled(1000, 1))

    const q = await payment(), first = await q.lost('drop', 1000)
    await q.passes(minute)
    const sentBefore = (await posts(q.intent)).length
    await stripe.setRefundMode(q.intent, 'slow')
    const retries = await Promise.all([q.refund(1000), q.refund(1000)])
    await stripe.setRefundMode(q.intent, 'succeeded')
    const sent = (await posts(q.intent)).slice(sentBefore)
    expect(retries.map(row => row.status)).toContain(200)
    expect(sent.map(row => row.idempotencyKey)).toEqual(first.keys)
    expect(await q.totals()).toEqual(settled(1000, 1))

    const r = await payment()
    await stripe.setRefundMode(r.intent, 'slow')
    const original = r.refund(1000)
    while (!(await posts(r.intent)).length) await new Promise(resolve => setTimeout(resolve, 5))
    await r.passes(minute)
    const during = await r.refund(1000)
    await stripe.setRefundMode(r.intent, 'succeeded')
    expect((await original).status).toBe(200)
    expect(new Set((await posts(r.intent)).map(row => row.idempotencyKey)).size).toBe(1)
    expect(await r.totals()).toEqual(settled(1000, 1))

    const t = await payment()
    await t.lost('drop', 1000)
    await t.passes(25 * hour)
    await stripe.expireRefundKeys(t.intent)
    const expired = await Promise.all([t.refund(1000), t.refund(1000)])
    expect(expired).toEqual([expect.objectContaining({ status: 400, posts: 0 }), expect.objectContaining({ status: 400, posts: 0 })])
    expect(await t.totals()).toEqual(settled(0, 0))
    record.concurrent = { first: both.map(row => row.status).sort(), retries: retries.map(row => row.status).sort(), retryPosts: sent.length,
      duringOriginal: during.status, afterWindow: expired.map(row => ({ status: row.status, posts: row.posts })), totals: [await p.totals(), await q.totals(), await r.totals(), await t.totals()] }
  }
  // A list read that fails part-way books nothing and releases nothing. The complete list, read in pages,
  // settles the lost request and three refunds made in the Dashboard.
  {
    const p = await payment()
    for (const amount of [100, 200, 300]) await stripe.refundOutsidePencil(p.intent, amount)
    await p.lost('drop-after-create', 1000)
    await stripe.setRefundList(p.intent, { mode: 'page-error', pageSize: 2 })
    const unread = await p.refund(1000)
    expect(unread).toMatchObject({ status: 400, posts: 0, message: expect.stringContaining('could not read') })
    expect(await deliver(await p.chargeRefunded())).toMatchObject({ status: 400, outcome: 'refund-list-unavailable' })
    expect(await p.totals()).toEqual({ pencil: 0, stripe: 1600, stripeRefunds: 4 })
    await stripe.setRefundList(p.intent, { mode: 'ok', pageSize: 2 })
    expect(await deliver(await p.chargeRefunded())).toMatchObject({ status: 200, outcome: 'applied' })
    await stripe.setRefundList(p.intent, { mode: 'ok' })
    expect(await p.totals()).toEqual(settled(1600, 4))
    expect((await stripe.state()).requests.some(row => row.method === 'GET' && row.path.includes(encodeURIComponent(p.intent)) && row.path.includes('starting_after='))).toBe(true)
    // A list that leaves out a refund Pencil already holds is not complete, so nothing is taken from it.
    await stripe.setRefundList(p.intent, { mode: 'stale' })
    expect(await deliver(await p.chargeRefunded())).toMatchObject({ status: 400, outcome: 'refund-list-stale' })
    await stripe.setRefundList(p.intent, { mode: 'ok' })
    expect(await p.totals()).toEqual(settled(1600, 4))
    record.paged = { unread, totals: await p.totals() }
  }
  // A Dashboard refund that succeeds and later fails leaves the total, and a stale success event for it
  // cannot bring it back. A 0.7.3 request whose refund is still pending stays reserved until that refund settles.
  {
    const p = await payment()
    expect(await p.refund(1000)).toMatchObject({ status: 200, posts: 1 })
    const outside = await stripe.refundOutsidePencil(p.intent, 500)
    expect(await deliver(await p.chargeRefunded())).toMatchObject({ status: 200, outcome: 'applied' })
    expect(await p.totals()).toEqual(settled(1500, 2))
    const failed = await stripe.settleRefund(outside.id, 'failed')
    expect(await deliver(await stripeEvent('refund.updated', failed))).toMatchObject({ status: 200, outcome: 'applied' })
    expect(await deliver(await stripeEvent('refund.updated', outside))).toMatchObject({ status: 200 })
    expect(await p.totals()).toEqual(settled(1000, 2))

    const q = await payment(), key = await q.reservedBeforeUpgrade(1000)
    await stripe.setRefundMode(q.intent, 'pending')
    const slow = await stripe.refundOutsidePencil(q.intent, 1000, key)
    await stripe.setRefundMode(q.intent, 'succeeded')
    expect(await deliver(await q.chargeRefunded({ id: 'req_test_7', idempotency_key: key }))).toMatchObject({ status: 200 })
    expect(await q.totals()).toEqual({ pencil: 0, stripe: 0, stripeRefunds: 1 })
    const processing = await q.refund(1000)
    expect(processing).toMatchObject({ status: 400, posts: 0, message: expect.stringContaining('still processing') })
    expect(await deliver(await stripeEvent('refund.updated', await stripe.settleRefund(slow.id, 'succeeded')))).toMatchObject({ status: 200, outcome: 'applied' })
    expect(await q.totals()).toEqual(settled(1000, 1))
    record.outside = { failedLater: await p.totals(), processing, pendingThenSucceeded: await q.totals() }
  }
  // Across every case the period reconciliation agrees with Stripe, and erasing a payment removes its attempts.
  let pencil = 0, refunded = 0
  for (const row of payments) { const totals = await row.totals(); pencil += totals.pencil; refunded += totals.stripe }
  expect(pencil).toBe(refunded)
  const reconciled = await (await door.call('/api/app/payments/reconcile', { period: new Date().toISOString().slice(0, 7) })).json()
  expect(reconciled).toMatchObject({ pencil: payments.length * 4000 - refunded, providerPaid: payments.length * 4000, providerRefunded: refunded, mismatch: false })
  record.reconciliation = reconciled
  for (const row of payments) expect((await door.call(`/api/app/responses/${row.responseId}`, {}, { method: 'DELETE' })).status).toBe(204)
  expect(await env.DB.prepare(`SELECT COUNT(*) AS attempts FROM payment_refund_attempts WHERE response_id IN (${payments.map(() => '?').join(',')})`)
    .bind(...payments.map(row => row.responseId)).first()).toEqual({ attempts: 0 })
  return record
}
