import { expect } from 'vitest'
import { deliver, stripe, stripeEvent } from './payment-fixture'
import { type RefundCase, settled } from './refund-cases'

export async function refundStatusLag(payment: RefundCase) {
  // B counts the refund after it fails. A counts the refund both while it is pending and after it succeeds.
  // The charge total therefore fits the lagging list in both cases.
  const cases = [
    { model: 'B', before: 'succeeded', after: 'failed' },
    { model: 'A', before: 'pending', after: 'succeeded' },
  ] as const

  const amount = 500
  for (const { model, before, after } of cases) {
    const p = await payment(model)
    await stripe.setRefundMode(p.intent, before)
    const dashboard = await stripe.refundOutsidePencil(p.intent, amount)
    expect(await deliver(await p.chargeRefunded())).toMatchObject({ status: 200, outcome: 'applied' })
    const booked = before === 'succeeded' ? amount : 0
    expect(await p.totals()).toEqual(settled(booked, 1))

    const updated = await stripe.settleRefund(dashboard.id, after)
    const event = await stripeEvent('refund.updated', updated)
    const refunded = after === 'succeeded' ? amount : 0
    await stripe.setRefundList(p.intent, { mode: 'ok', asOf: { [dashboard.id]: before } })
    expect(await deliver(event)).toMatchObject({ status: 400, outcome: 'refund-list-stale' })
    expect(await p.totals()).toEqual({ pencil: booked, stripe: refunded, stripeRefunds: 1 })

    await stripe.setRefundList(p.intent, { mode: 'ok' })
    expect(await deliver(event)).toMatchObject({ status: 200, outcome: 'applied' })
    expect(await p.totals()).toEqual(settled(refunded, 1))
    expect(await deliver(event)).toMatchObject({ status: 200, outcome: 'duplicate' })
    expect(await p.totals()).toEqual(settled(refunded, 1))
  }
}
