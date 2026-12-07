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

/** PAY-005: an unconfirmed refund recovers through the owner's refund route and the Stripe webhook route, with
 * loopback Stripe as the only provider. Each case ends with Pencil's ledger equal to Stripe's succeeded refunds.
 * Storage is touched only to stand for what no route can do: Pencil 0.7.3 leaving a reservation, and time passing. */
export async function refundRecovery(door: Door) {
  const record: Record<string, unknown> = {}, payments: Array<{ responseId: string; totals: () => Promise<{ pencil: number; stripe: number }> }> = []
  const payment = async () => {
    const paid = await door.pay(), { responseId, intent, charge } = paid
    const refunds = async () => (await stripe.state()).refunds.filter(row => row.payment_intent === intent)
    const posts = async () => (await stripe.state()).requests.filter(row => row.method === 'POST' && row.path === '/v1/refunds' && row.form.payment_intent === intent)
    const ledger = async () => {
      const row = (await (await door.call('/api/app/payments')).json() as { payments: Array<{ responseId: string; state: string; refundedAmount: number }> }).payments.find(row => row.responseId === responseId)!
      return { state: row.state, refunded: row.refundedAmount }
    }
    const refund = async (amount: number) => {
      const before = (await posts()).length, response = await door.call(`/api/app/payments/${responseId}/refund`, { amount, confirm: true })
      const sent = (await posts()).slice(before)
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
    const reservedBeforeUpgrade = async (amount: number, upgradedSecondsAgo: number) => {
      const carry = __PENCIL_CORE_MIGRATIONS__.find(row => row.name.startsWith('0081_'))!.queries.find(query => query.includes('INSERT INTO payment_refund_attempts'))!
      await env.DB.prepare('UPDATE response_payments SET refund_requested=? WHERE response_id=?').bind(amount, responseId).run()
      await env.DB.prepare(`${carry.trim().replace(/;$/, '')} AND response_id = ?`).bind(responseId).run()
      await passes(upgradedSecondsAgo)
      const key = `pencil-refund:${responseId}:${amount}`
      expect(await env.DB.prepare("SELECT id FROM payment_refund_attempts WHERE response_id=? AND status='pending'").bind(responseId).first()).toEqual({ id: key })
      return key
    }
    const passes = (seconds: number) => env.DB.prepare("UPDATE payment_refund_attempts SET created_at=created_at-? WHERE response_id=? AND status='pending'").bind(seconds, responseId).run()
    const lost = async (mode: 'drop' | 'drop-after-create' | 'server-error' | 'server-error-cached' | 'rate-limited', amount: number) => {
      await stripe.setRefundMode(intent, mode)
      try { return await refund(amount) } finally { await stripe.setRefundMode(intent, 'succeeded') }
    }
    payments.push({ responseId, totals })
    return { ...paid, refunds, refund, totals, ledger, chargeRefunded, reservedBeforeUpgrade, passes, lost }
  }
  const settled = (pencil: number, stripeRefunds: number) => ({ pencil, stripe: pencil, stripeRefunds })

  // P1: a 0.7.3 request was in flight at the upgrade and Stripe completed it. The endpoint keeps 0.7.3's
  // subscription, so only charge.refunded and refund.updated arrive.
  {
    const p = await payment(), key = await p.reservedBeforeUpgrade(1000, 0)
    const old = await stripe.refundOutsidePencil(p.intent, 1000, key)
    const held = await p.refund(500)
    expect(held).toMatchObject({ status: 400, posts: 0 })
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
    record.P1 = { held, next, totals: await p.totals() }
  }
  // P1, without the request named on the event: the total is booked at once and the reservation is held for
  // the hour in which the old request could still be running. The owner is then told before anything is issued.
  {
    const p = await payment(), key = await p.reservedBeforeUpgrade(1000, 0)
    await stripe.refundOutsidePencil(p.intent, 1000, key)
    expect(await deliver(await p.chargeRefunded())).toMatchObject({ status: 200, outcome: 'applied' })
    expect(await p.totals()).toEqual(settled(1000, 1))
    const held = await p.refund(500)
    expect(held).toMatchObject({ status: 400, posts: 0 })
    // An unrelated event after the hour books what Stripe shows and leaves the release to the owner's request.
    await p.passes(hour)
    expect(await deliver(await p.chargeRefunded())).toMatchObject({ status: 200 })
    const told = await p.refund(500)
    expect(told).toMatchObject({ status: 400, posts: 0, message: expect.stringContaining('released its reservation') })
    const next = await p.refund(500)
    expect(next).toMatchObject({ status: 200, posts: 1 })
    expect(await p.totals()).toEqual(settled(1500, 2))
    record.P1_unnamed = { held, told, next, totals: await p.totals() }
  }
  // P2: the refund 0.7.3 requested had already failed at Stripe. No event names it. The owner's retry reads
  // the failed refund from Stripe and issues exactly one new refund under a new key.
  {
    const p = await payment(), key = await p.reservedBeforeUpgrade(1000, 0)
    await stripe.setRefundMode(p.intent, 'failed')
    const failed = await stripe.refundOutsidePencil(p.intent, 1000, key)
    await stripe.setRefundMode(p.intent, 'succeeded')
    expect(failed.status).toBe('failed')
    const held = await p.refund(1000)
    expect(held).toMatchObject({ status: 400, posts: 0 })
    // Stripe redelivers the failure. It carries no request key, so the first hour's hold stands.
    expect(await deliver(await stripeEvent('refund.updated', failed))).toMatchObject({ status: 200 })
    expect(await p.refund(1000)).toMatchObject({ status: 400, posts: 0 })
    await p.passes(hour)
    const retry = await p.refund(1000)
    expect(retry).toMatchObject({ status: 200, posts: 1 })
    expect(retry.keys).not.toContain(key)
    expect(await p.totals()).toEqual(settled(1000, 2))
    record.P2 = { held, retry, totals: await p.totals() }
  }
  // P2, where the redelivered failure arrives after the hour: the event alone releases the reservation.
  {
    const p = await payment(), key = await p.reservedBeforeUpgrade(1000, 2 * hour)
    await stripe.setRefundMode(p.intent, 'failed')
    const failed = await stripe.refundOutsidePencil(p.intent, 1000, key)
    await stripe.setRefundMode(p.intent, 'succeeded')
    const event = await stripeEvent('refund.failed', failed)
    expect(await deliver(event)).toMatchObject({ status: 200, outcome: 'applied' })
    expect(await deliver(event)).toMatchObject({ status: 200, outcome: 'duplicate' })
    const retry = await p.refund(1000)
    expect(retry).toMatchObject({ status: 200, posts: 1 })
    expect(await p.totals()).toEqual(settled(1000, 2))
    record.P2_event = { retry, totals: await p.totals() }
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
    record.P3 = { first, retry, totals: await p.totals() }
  }
  // P3 on 0.7.3's subscription: charge.refunded alone settles the reservation from the refund list.
  {
    const p = await payment(), first = await p.lost('drop-after-create', 1000)
    const charge = await p.chargeRefunded({ id: 'req_test_3', idempotency_key: first.keys[0]! })
    expect(await deliver(charge)).toMatchObject({ status: 200, outcome: 'applied' })
    expect(await deliver(charge)).toMatchObject({ status: 200, outcome: 'duplicate' })
    expect(await p.totals()).toEqual(settled(1000, 1))
    const next = await p.refund(500)
    expect(next).toMatchObject({ status: 200, posts: 1 })
    expect(await p.totals()).toEqual(settled(1500, 2))
    record.P3_event = { next, totals: await p.totals() }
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
    record.P3_other_amount = { told, totals: await p.totals() }
  }
  // P3 where Stripe's list does not show the refund yet: the same key goes out again and Stripe answers with
  // the refund it already made.
  {
    const p = await payment(), first = await p.lost('drop-after-create', 1000)
    await stripe.setRefundList(p.intent, { mode: 'stale' })
    const retry = await p.refund(1000)
    await stripe.setRefundList(p.intent, { mode: 'ok' })
    expect(retry).toMatchObject({ status: 200, posts: 1, keys: first.keys })
    expect(await p.totals()).toEqual(settled(1000, 1))
    record.P3_stale_list = { retry, totals: await p.totals() }
  }
  // P3 a day later, after Stripe has dropped the key: the refund is still found by its metadata.
  {
    const p = await payment()
    await p.lost('drop-after-create', 1000)
    await p.passes(25 * hour)
    await stripe.expireRefundKeys(p.intent)
    const retry = await p.refund(1000)
    expect(retry).toMatchObject({ status: 200, posts: 0 })
    expect(await p.totals()).toEqual(settled(1000, 1))
    record.P3_aged_key = { retry, totals: await p.totals() }
  }
  // P4: Stripe never ran the request (503, 429 or no connection). A different amount is refused while the
  // outcome is open. The same amount repeats the same key and Stripe makes one refund.
  for (const mode of ['server-error', 'rate-limited', 'drop'] as const) {
    const p = await payment(), first = await p.lost(mode, 1000)
    expect(first).toMatchObject({ status: 400, posts: 1, message: expect.stringContaining('stays reserved') })
    expect(await p.totals()).toEqual(settled(0, 0))
    const other = await p.refund(500)
    expect(other).toMatchObject({ status: 400, posts: 0 })
    const retry = await p.refund(1000)
    expect(retry).toMatchObject({ status: 200, posts: 1, keys: first.keys })
    expect(await p.totals()).toEqual(settled(1000, 1))
    record[`P4_${mode}`] = { first, other, retry, totals: await p.totals() }
  }
  // P4 where Stripe failed inside the request and keeps that 500 for the key. Stripe calls this outcome
  // indeterminate, so the reservation stays until the key's day has passed and the list still shows no refund.
  // Pencil then releases it and says so, and only the next request issues a refund.
  let recovered: { p: Awaited<ReturnType<typeof payment>>; key: string }
  {
    const p = await payment(), first = await p.lost('server-error-cached', 1000)
    const again = await p.refund(1000)
    expect(again).toMatchObject({ status: 400, posts: 1, keys: first.keys })
    expect(await p.totals()).toEqual(settled(0, 0))
    await p.passes(25 * hour)
    await stripe.expireRefundKeys(p.intent)
    // A day on, an event for a Dashboard refund books that refund and leaves the reservation to the owner.
    await stripe.refundOutsidePencil(p.intent, 300)
    expect(await deliver(await p.chargeRefunded())).toMatchObject({ status: 200, outcome: 'applied' })
    expect(await p.totals()).toEqual(settled(300, 1))
    const told = await p.refund(1000)
    expect(told).toMatchObject({ status: 400, posts: 0, message: expect.stringContaining('released its reservation') })
    const retry = await p.refund(1000)
    expect(retry).toMatchObject({ status: 200, posts: 1 })
    expect(retry.keys).not.toEqual(first.keys)
    expect(await p.totals()).toEqual(settled(1300, 2))
    record.P4_cached_500 = { first, again, told, retry, totals: await p.totals() }
    recovered = { p, key: first.keys[0]! }
  }
  // Stripe's incident recovery can still create the refund for a request it answered with a 500. Its event
  // carries the released request's key, and the ledger follows Stripe.
  {
    const { p, key } = recovered, late = await stripe.refundOutsidePencil(p.intent, 1000, undefined, { pencil_refund_attempt: key })
    expect(await deliver(await stripeEvent('refund.created', late))).toMatchObject({ status: 200, outcome: 'applied' })
    expect(await p.totals()).toEqual(settled(2300, 3))
    record.late_creation = { totals: await p.totals() }
  }
  // Two requests at once: a first refund, and a retry while Stripe is still running the original.
  {
    const p = await payment(), both = await Promise.all([p.refund(1000), p.refund(1000)])
    expect(both.map(row => row.status)).toContain(200)
    expect(await p.totals()).toEqual(settled(1000, 1))
    const q = await payment(), first = await q.lost('drop', 1000)
    await stripe.setRefundMode(q.intent, 'slow')
    const retries = await Promise.all([q.refund(1000), q.refund(1000)])
    await stripe.setRefundMode(q.intent, 'succeeded')
    expect(retries.map(row => row.status)).toContain(200)
    expect(retries.flatMap(row => row.keys).every(key => key === first.keys[0])).toBe(true)
    expect(await q.totals()).toEqual(settled(1000, 1))
    record.concurrent = { first: both.map(row => row.status).sort(), retries: retries.map(row => row.status).sort(), totals: [await p.totals(), await q.totals()] }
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
    record.paged = { unread, totals: await p.totals() }
  }
  // A Dashboard refund that succeeds and later fails leaves the total, and a stale success event for it
  // cannot bring it back. A refund still pending elsewhere keeps a 0.7.3 reservation open.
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

    const q = await payment(), key = await q.reservedBeforeUpgrade(1000, 2 * hour)
    await stripe.setRefundMode(q.intent, 'pending')
    const slow = await stripe.refundOutsidePencil(q.intent, 1000, key)
    await stripe.setRefundMode(q.intent, 'succeeded')
    const held = await q.refund(1000)
    expect(held).toMatchObject({ status: 400, posts: 0 })
    expect(await deliver(await q.chargeRefunded())).toMatchObject({ status: 200 })
    expect(await q.totals()).toEqual({ pencil: 0, stripe: 0, stripeRefunds: 1 })
    expect(await deliver(await stripeEvent('refund.updated', await stripe.settleRefund(slow.id, 'succeeded')))).toMatchObject({ status: 200, outcome: 'applied' })
    expect(await q.totals()).toEqual(settled(1000, 1))
    record.outside = { failedLater: await p.totals(), held, pendingThenSucceeded: await q.totals() }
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
