import { expect } from 'vitest'
import { deliver, stripe, stripeEvent, type StripeChargeRefundedModel } from './payment-fixture'
import { minute, type RefundCase, settled } from './refund-cases'
import { mixedStatusRefunds } from './refund-mixed-status'

/** PAY-005: what counts as evidence. A 0.7.3 reservation takes a refund only from Stripe's creation event naming
 * both, never from a refund that merely fits. The amount counted for refunds made outside Pencil survives a list
 * that is empty or incomplete on the owner's route and on the webhook route, and falls only with a refund Pencil
 * counted by id, once. */
export async function refundEvidence(payment: RefundCase, model: StripeChargeRefundedModel) {
  const record: Record<string, unknown> = {}
  const returned = async (p: Awaited<ReturnType<RefundCase>>, except: string[] = []) =>
    (await p.refunds()).filter(row => row.status === 'succeeded' && !except.includes(row.id)).reduce((sum, row) => sum + row.amount, 0)

  // A charge event names a 0.7.3 request. Its own refund and a Dashboard refund of the same amount were made in
  // the same second. Neither is tied to the request by fitting, so when the Dashboard refund fails the reservation
  // stays and no new key leaves. The creation event of the request's own refund then releases it.
  {
    const p = await payment(), key = await p.reservedBeforeUpgrade(1000), named = { id: 'req_test_8', idempotency_key: key }
    const own = await stripe.refundOutsidePencil(p.intent, 1000, key), dashboard = await stripe.refundOutsidePencil(p.intent, 1000)
    await stripe.backdateRefund(dashboard.id, dashboard.created - own.created)
    expect(await deliver(await p.chargeRefunded(named, own.created))).toMatchObject({ status: 200, outcome: 'applied' })
    expect(await p.totals()).toEqual(settled(2000, 2))
    const failed = await stripe.settleRefund(dashboard.id, 'failed')
    expect(await deliver(await stripeEvent('refund.updated', failed))).toMatchObject({ status: 200, outcome: 'applied' })
    expect(await p.totals()).toEqual(settled(1000, 2))
    const held = await p.held([1000, 500])
    expect(held.message).toContain(key)
    // The Dashboard refund's own creation event names no request of Pencil's, and an update is not a creation.
    expect(await deliver(await stripeEvent('refund.created', failed))).toMatchObject({ status: 200 })
    expect(await deliver(await stripeEvent('refund.updated', own, { request: named }))).toMatchObject({ status: 200 })
    await p.held([1000])
    const intent = { asked: 1000, returnedByStripe: await returned(p, [dashboard.id]), newKeysSent: (await p.refunds()).length - 2 }
    expect(await deliver(await stripeEvent('refund.created', own, { request: named }))).toMatchObject({ status: 200, outcome: 'applied' })
    expect(await p.totals()).toEqual(settled(1000, 2))
    const next = await p.refund(500)
    expect(next).toMatchObject({ status: 200, posts: 1 })
    expect(await p.totals()).toEqual(settled(1500, 3))
    record.legacy_same_second = { held, intent, next, totals: await p.totals() }
  }
  // The same request, with a list that leaves out its own refund and shows the Dashboard refund as the only
  // one that fits. That refund is counted as made elsewhere and the request takes nothing. A charge event that
  // counted both refunds is refused on the same list.
  {
    const p = await payment(), key = await p.reservedBeforeUpgrade(1000), named = { id: 'req_test_9', idempotency_key: key }
    const own = await stripe.refundOutsidePencil(p.intent, 1000, key), charge = await p.chargeRefunded(named, own.created)
    const dashboard = await stripe.refundOutsidePencil(p.intent, 1000)
    await stripe.backdateRefund(dashboard.id, dashboard.created - own.created)
    await stripe.setRefundList(p.intent, { mode: 'ok', omit: [own.id] })
    expect(await deliver(charge)).toMatchObject({ status: 400, outcome: 'refund-list-stale' })
    expect(await p.totals()).toEqual({ pencil: 0, stripe: 2000, stripeRefunds: 2 })
    expect(await deliver(await p.chargeRefunded(named))).toMatchObject({ status: 400, outcome: 'refund-list-stale' })
    await stripe.setRefundList(p.intent, { mode: 'ok' })
    expect(await deliver(await stripeEvent('refund.updated', await stripe.settleRefund(dashboard.id, 'failed')))).toMatchObject({ status: 200, outcome: 'applied' })
    expect(await p.totals()).toEqual(settled(1000, 2))
    const held = await p.held([1000])
    expect(await deliver(await stripeEvent('refund.created', own, { request: named }))).toMatchObject({ status: 200, outcome: 'applied' })
    expect(await p.totals()).toEqual(settled(1000, 2))
    record.legacy_only_candidate_on_incomplete_list = { held, intent: { asked: 1000, returnedByStripe: await returned(p) }, totals: await p.totals() }
  }
  // The owner's route. A 0.7.3 reservation and a $5 Dashboard refund already booked. The owner asks again while
  // Stripe's list reads empty, then while it leaves out one of two booked refunds: nothing changes either time.
  // A refund's own failure lowers the total once, however often Stripe reports it, and a failed refund on the
  // list does not make up for a counted one that is missing.
  {
    const p = await payment()
    await p.reservedBeforeUpgrade(1000)
    const first = await stripe.refundOutsidePencil(p.intent, 500)
    expect(await deliver(await p.chargeRefunded())).toMatchObject({ status: 200, outcome: 'applied' })
    expect(await p.totals()).toEqual(settled(500, 1))
    await stripe.setRefundList(p.intent, { mode: 'stale' })
    const empty = await p.refund(500)
    expect(empty).toMatchObject({ status: 400, posts: 0, message: expect.stringContaining('could not read') })
    expect(await p.totals()).toEqual(settled(500, 1))
    await stripe.setRefundList(p.intent, { mode: 'ok' })
    const second = await stripe.refundOutsidePencil(p.intent, 300)
    expect(await deliver(await p.chargeRefunded())).toMatchObject({ status: 200, outcome: 'applied' })
    await stripe.setRefundList(p.intent, { mode: 'ok', omit: [second.id] })
    const partial = await p.refund(500)
    expect(partial).toMatchObject({ status: 400, posts: 0, message: expect.stringContaining('could not read') })
    expect(await p.totals()).toEqual(settled(800, 2))
    await stripe.setRefundList(p.intent, { mode: 'ok' })
    const failed = await stripe.settleRefund(second.id, 'failed')
    expect(await deliver(await stripeEvent('refund.updated', failed))).toMatchObject({ status: 200, outcome: 'applied' })
    expect(await deliver(await stripeEvent('refund.failed', failed))).toMatchObject({ status: 200, outcome: 'applied' })
    await p.held([500])
    expect(await p.totals()).toEqual(settled(500, 2))
    const third = await stripe.refundOutsidePencil(p.intent, 300)
    expect(await deliver(await p.chargeRefunded())).toMatchObject({ status: 200, outcome: 'applied' })
    await stripe.setRefundList(p.intent, { mode: 'ok', omit: [third.id] })
    expect(await p.refund(500)).toMatchObject({ status: 400, posts: 0, message: expect.stringContaining('could not read') })
    expect(await deliver(await stripeEvent('refund.updated', failed))).toMatchObject({ status: 400, outcome: 'refund-list-stale' })
    expect(await p.totals()).toEqual(settled(800, 3))
    // The current charge also exposes an omitted refund Pencil has never seen. Redelivery can book it later.
    const unseen = await stripe.refundOutsidePencil(p.intent, 200)
    await stripe.setRefundList(p.intent, { mode: 'ok', omit: [unseen.id] })
    expect(await deliver(await stripeEvent('refund.updated', first))).toMatchObject({ status: 400, outcome: 'refund-list-stale' })
    expect(await p.totals()).toEqual({ pencil: 800, stripe: 1000, stripeRefunds: 4 })
    await stripe.setRefundList(p.intent, { mode: 'ok' })
    const held = await p.held([500])
    expect(await p.totals()).toEqual(settled(1000, 4))
    record.stale_owner_route = { empty, partial, held, totals: await p.totals() }
  }
  // A recent, unbound reservation can retry once the complete Stripe list accounts for an unseen Dashboard refund.
  {
    const p = await payment()
    await stripe.refundOutsidePencil(p.intent, 400)
    expect(await deliver(await p.chargeRefunded())).toMatchObject({ status: 200, outcome: 'applied' })
    const lost = await p.lost('server-error', 1000)
    expect(lost).toMatchObject({ status: 400, posts: 1, keys: [expect.any(String)] })
    const unseen = await stripe.refundOutsidePencil(p.intent, 200)
    await stripe.setRefundList(p.intent, { mode: 'ok', omit: [unseen.id] })
    await p.passes(2 * minute)
    const shortList = await p.refund(1000)
    const beforeRetry = await p.totals()
    expect(shortList).toMatchObject({ status: 400, posts: 0, keys: [], message: expect.stringContaining('could not read') })
    expect(beforeRetry).toEqual({ pencil: 400, stripe: 600, stripeRefunds: 2 })

    await stripe.setRefundList(p.intent, { mode: 'ok' })
    const retry = await p.refund(1000)
    expect(retry).toMatchObject({ status: 200, posts: 1, keys: lost.keys })
    const totals = await p.totals()
    expect(totals).toEqual(settled(1600, 3))
    record.short_list_open_unbound = { lost, shortList, beforeRetry, retry, totals }
  }
  // The webhook route. The payment's only request was refused on its first send, so Pencil holds no refund of its
  // own. A $35 Dashboard refund is booked. Later events for it meet an empty list and are refused for redelivery.
  {
    const p = await payment(), outside = await stripe.refundOutsidePencil(p.intent, 3500)
    expect(await p.refund(1000)).toMatchObject({ status: 400, posts: 1, message: expect.stringContaining('rejected') })
    expect(await deliver(await p.chargeRefunded())).toMatchObject({ status: 200, outcome: 'applied' })
    expect(await p.totals()).toEqual(settled(3500, 1))
    await stripe.setRefundList(p.intent, { mode: 'stale' })
    const stale = [await deliver(await stripeEvent('refund.updated', outside)), await deliver(await p.chargeRefunded())]
    expect(stale).toEqual([expect.objectContaining({ status: 400, outcome: 'refund-list-stale' }), expect.objectContaining({ status: 400, outcome: 'refund-list-stale' })])
    expect(await p.totals()).toEqual(settled(3500, 1))
    await stripe.setRefundList(p.intent, { mode: 'ok' })
    expect(await deliver(await stripeEvent('refund.updated', outside))).toMatchObject({ status: 200, outcome: 'applied' })
    expect(await p.totals()).toEqual(settled(3500, 1))
    record.stale_webhook_route = { stale: stale.map(row => row.outcome), totals: await p.totals() }
  }
  // A refund carried forward from 0.7.3 has an amount without an id. An empty list preserves that amount.
  // The first complete list identifies the refund, so a later failure removes it from the ledger.
  {
    const p = await payment(), outside = await stripe.refundOutsidePencil(p.intent, 500)
    await p.partiallyRefundedBeforeUpgrade(outside.amount, outside.created)
    expect(await p.totals()).toEqual(settled(500, 1))
    const first = await p.lost('drop', 1000)
    await p.passes(minute)
    await stripe.setRefundList(p.intent, { mode: 'stale' })
    const retry = await p.refund(1000)
    expect(retry).toMatchObject({ status: 200, posts: 1, keys: first.keys })
    expect(await p.totals()).toEqual(settled(1500, 2))
    expect(await deliver(await stripeEvent('refund.updated', outside))).toMatchObject({ status: 400, outcome: 'refund-list-stale' })
    expect(await deliver(await p.chargeRefunded())).toMatchObject({ status: 400, outcome: 'refund-list-stale' })
    expect(await p.totals()).toEqual(settled(1500, 2))
    await stripe.setRefundList(p.intent, { mode: 'ok' })
    expect(await deliver(await p.chargeRefunded())).toMatchObject({ status: 200, outcome: 'applied' })
    expect(await p.totals()).toEqual(settled(1500, 2))
    expect(await deliver(await stripeEvent('refund.updated', await stripe.settleRefund(outside.id, 'failed')))).toMatchObject({ status: 200, outcome: 'applied' })
    expect(await p.totals()).toEqual(settled(1000, 2))

    // On a payment Pencil never refunded, two charge events record two Dashboard refunds by id.
    // When the first refund fails, the second still counts.
    const q = await payment(), early = await stripe.refundOutsidePencil(q.intent, 500)
    expect(await deliver(await q.chargeRefunded())).toMatchObject({ status: 200, outcome: 'applied' })
    expect(await deliver(await stripeEvent('refund.updated', early))).toMatchObject({ status: 200, outcome: 'applied' })
    expect(await q.totals()).toEqual(settled(500, 1))
    await stripe.refundOutsidePencil(q.intent, 300)
    expect(await deliver(await q.chargeRefunded())).toMatchObject({ status: 200, outcome: 'applied' })
    expect(await q.totals()).toEqual(settled(800, 2))
    expect(await deliver(await stripeEvent('refund.updated', await stripe.settleRefund(early.id, 'failed')))).toMatchObject({ status: 200, outcome: 'applied' })
    expect(await q.totals()).toEqual(settled(300, 2))
    record.total_booked_before_identity = { retry, totals: [await p.totals(), await q.totals()] }
  }
  record.mixed_status_list = await mixedStatusRefunds(payment, model)
  return record
}
