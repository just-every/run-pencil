import { expect } from 'vitest'
import { deliver, stripe, stripeEvent } from './payment-fixture'
import { minute, type RefundCase, settled } from './refund-cases'

/** R1: after an indeterminate result, only Stripe's evidence makes another refund safe. */
export async function unresolvedRefunds(payment: RefundCase) {
  const record: Record<string, unknown> = {}
  const hour = 3600, year = 365 * 24 * hour
  // Stripe failed inside the request and keeps that 500 for the key. Stripe calls this outcome indeterminate.
  // Every repeat inside the window gets the same 500. After the window nothing more is sent: neither a day nor
  // a year nor an empty refund list releases the amount. A Dashboard refund made for another reason is booked
  // beside it. The owner is told not to refund again until Stripe has shown what the request did.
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
    // The owner waits, as told. Stripe's incident recovery then creates the refund for that request, and its
    // event carries the request's key. The ledger shows the one $10 refund the owner asked for, and the payment
    // can be refunded again.
    const late = await stripe.refundOutsidePencil(p.intent, 1000, undefined, { pencil_refund_attempt: first.keys[0]! })
    expect(await deliver(await stripeEvent('refund.created', late))).toMatchObject({ status: 200, outcome: 'applied' })
    expect(await p.totals()).toEqual(settled(1300, 2))
    const next = await p.refund(500)
    expect(next).toMatchObject({ status: 200, posts: 1 })
    expect(await p.totals()).toEqual(settled(1800, 3))
    record.cached_500_then_late_success = { first, again, held, intent: { asked: 1000, returnedByStripe: late.amount, refundsCarryingItsKey: (await p.refunds()).filter(row => row.metadata.pencil_refund_attempt === first.keys[0]).length }, next, totals: await p.totals() }
  }
  // The same late success with no event delivered. Stripe shows no refund for the payment, and the owner, as
  // told, issues none. The owner's next request reads the late refund from Stripe's list: $10 asked, $10 returned.
  {
    const p = await payment(), first = await p.lost('server-error-cached', 1000)
    await p.passes(25 * hour)
    await stripe.expireRefundKeys(p.intent)
    const held = await p.held([1000])
    expect(await p.totals()).toEqual(settled(0, 0))
    await stripe.refundOutsidePencil(p.intent, 1000, undefined, { pencil_refund_attempt: first.keys[0]! })
    const retry = await p.refund(1000)
    expect(retry).toMatchObject({ status: 200, posts: 0, message: expect.stringContaining('No second refund') })
    expect(await p.totals()).toEqual(settled(1000, 1))
    const returned = (await p.refunds()).filter(row => row.status === 'succeeded').reduce((sum, row) => sum + row.amount, 0)
    record.cached_500_late_success_from_list = { held, intent: { asked: 1000, returnedByStripe: returned }, retry, totals: await p.totals() }
  }
  // Stripe never answers for the request. The amount stays reserved for good. Once Stripe has shown that the
  // request made no refund, the owner refunds in the Stripe Dashboard, and Pencil books that refund from Stripe
  // while still sending nothing itself.
  {
    const p = await payment(), first = await p.lost('drop', 1000)
    await p.passes(25 * hour)
    await stripe.expireRefundKeys(p.intent)
    const held = await p.held([1000, 1000])
    expect(held.message).toContain(first.keys[0])
    await stripe.refundOutsidePencil(p.intent, 1000)
    expect(await deliver(await p.chargeRefunded())).toMatchObject({ status: 200, outcome: 'applied' })
    await p.passes(year)
    await p.held([1000, 500])
    expect(await p.totals()).toEqual(settled(1000, 1))
    expect((await p.refunds()).some(row => row.metadata.pencil_refund_attempt === first.keys[0])).toBe(false)
    record.never_answered_dashboard_refund = { held, totals: await p.totals() }
  }
  return record
}
