import { expect } from 'vitest'
import { deliver, stripe, stripeEvent, type StripeChargeRefundedModel } from './payment-fixture'
import { type RefundCase, settled } from './refund-cases'

export async function refundWebhookRecovery(payment: RefundCase, model: StripeChargeRefundedModel) {
  // The first list read fails. The old charge event can still book the Dashboard refund after Pencil's pending refund fails.
  {
    const p = await payment()
    await stripe.setRefundMode(p.intent, 'pending')
    expect(await p.refund(1000)).toMatchObject({ status: 200, posts: 1 })
    await stripe.setRefundMode(p.intent, 'succeeded')
    const [own] = await p.refunds()
    expect(own).toMatchObject({ status: 'pending' })
    await stripe.refundOutsidePencil(p.intent, 300)
    const charge = await p.chargeRefunded()

    await stripe.setRefundList(p.intent, { mode: 'page-error', pageSize: 1 })
    const first = await deliver(charge)
    await stripe.setRefundList(p.intent, { mode: 'ok' })
    expect(first).toMatchObject({ status: 400, outcome: 'refund-list-unavailable' })
    expect(await p.totals()).toEqual({ pencil: 0, stripe: 300, stripeRefunds: 2 })

    const failed = await stripe.settleRefund(own.id, 'failed')
    expect(await deliver(await stripeEvent('refund.updated', failed))).toMatchObject({ status: 200, outcome: 'applied' })
    expect(await p.totals()).toEqual({ pencil: 0, stripe: 300, stripeRefunds: 2 })
    expect(await deliver(charge)).toMatchObject({ status: 200, outcome: 'applied' })
    expect(await p.totals()).toEqual(settled(300, 2))
    expect(await deliver(charge)).toMatchObject({ status: 200, outcome: 'duplicate' })
    expect(await p.totals()).toEqual(settled(300, 2))
  }

  // The older charge event can be redelivered after a Dashboard refund is canceled.
  {
    const p = await payment()
    await stripe.setRefundMode(p.intent, 'pending')
    const pending = await stripe.refundOutsidePencil(p.intent, 1000)
    await stripe.setRefundMode(p.intent, 'succeeded')
    expect(await deliver(await p.chargeRefunded())).toMatchObject({ status: 200, outcome: 'applied' })
    await stripe.refundOutsidePencil(p.intent, 300)
    const charge = await p.chargeRefunded()

    await stripe.setRefundList(p.intent, { mode: 'page-error', pageSize: 1 })
    const first = await deliver(charge)
    await stripe.setRefundList(p.intent, { mode: 'ok' })
    expect(first).toMatchObject({ status: 400, outcome: 'refund-list-unavailable' })

    const canceled = await stripe.settleRefund(pending.id, 'canceled')
    expect(await deliver(await stripeEvent('refund.updated', canceled))).toMatchObject({ status: 200, outcome: 'applied' })
    expect(await p.totals()).toEqual(settled(300, 2))
    expect(await deliver(charge)).toMatchObject({ status: 200, outcome: 'applied' })
    expect(await p.totals()).toEqual(settled(300, 2))
  }

  // A first refund made in the Dashboard leaves the full capture available once Stripe reports its failure.
  // A charge event can report the failed refund as well as the full successful refund.
  {
    const p = await payment()
    await stripe.setRefundMode(p.intent, 'pending')
    const pending = await stripe.refundOutsidePencil(p.intent, 500)
    await stripe.setRefundMode(p.intent, 'succeeded')
    const pendingCharge = await p.chargeRefunded()
    await stripe.setRefundList(p.intent, { mode: 'stale' })
    expect(await deliver(pendingCharge)).toMatchObject({ status: 400, outcome: 'refund-list-stale' })
    await stripe.setRefundList(p.intent, { mode: 'ok' })
    expect(await deliver(pendingCharge)).toMatchObject({ status: 200, outcome: 'applied' })
    expect(await p.totals()).toEqual(settled(0, 1))

    const failed = await stripe.settleRefund(pending.id, 'failed')
    expect(await deliver(await stripeEvent('refund.updated', failed))).toMatchObject({ status: 200, outcome: 'applied' })
    expect(await deliver(await stripeEvent('refund.failed', failed))).toMatchObject({ status: 200, outcome: 'applied' })
    expect(await p.totals()).toEqual(settled(0, 1))
    expect(await p.refund(4000)).toMatchObject({ status: 200, posts: 1 })
    expect(await p.totals()).toEqual(settled(4000, 2))
    const charge = await p.chargeRefunded()
    const payload = JSON.parse(charge.body) as { data: { object: { amount_refunded: number } } }
    expect(payload.data.object.amount_refunded).toBe(model === 'B' ? 4500 : 4000)
    expect(await deliver(charge)).toMatchObject({ status: 200, outcome: 'applied' })
    expect(await p.totals()).toEqual(settled(4000, 2))
  }

  // A replay of an applied charge event is acknowledged even when Stripe's refund list is stale.
  {
    const p = await payment()
    await stripe.setRefundMode(p.intent, 'pending')
    expect(await p.refund(1000)).toMatchObject({ status: 200, posts: 1 })
    await stripe.setRefundMode(p.intent, 'succeeded')
    const charge = await p.chargeRefunded()
    expect(await deliver(charge)).toMatchObject({ status: 200, outcome: 'applied' })
    const [own] = await p.refunds()
    const failed = await stripe.settleRefund(own.id, 'failed')
    expect(await deliver(await stripeEvent('refund.failed', failed))).toMatchObject({ status: 200, outcome: 'applied' })

    const listReads = async () => (await stripe.state()).requests.filter(row =>
      row.method === 'GET' && row.path.includes(`payment_intent=${encodeURIComponent(p.intent)}`)).length
    const readsBefore = await listReads()
    await stripe.setRefundList(p.intent, { mode: 'stale' })
    const replay = await deliver(charge)
    await stripe.setRefundList(p.intent, { mode: 'ok' })
    expect(replay).toMatchObject({ status: 200, outcome: 'duplicate' })
    expect(await listReads()).toBe(readsBefore)
    expect(await p.totals()).toEqual(settled(0, 1))
  }
}
