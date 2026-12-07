import { expect } from 'vitest'
import { deliver, stripe, stripeEvent } from './payment-fixture'
import { posts, type RefundCase, settled } from './refund-cases'

export async function mixedStatusRefunds(payment: RefundCase) {
  const p = await payment()
  const observe = async <T>(response: Promise<T>) => ({ response: await response, totals: await p.totals() })

  await stripe.setRefundMode(p.intent, 'pending')
  const pending = await observe(p.refund(1000))
  await stripe.setRefundMode(p.intent, 'succeeded')
  const earlier = await stripe.refundOutsidePencil(p.intent, 600)
  const known = await stripe.refundOutsidePencil(p.intent, 300)
  const booked = await observe(deliver(await p.chargeRefunded()))

  // Stripe's succeeded total is unchanged when the earlier refund fails and another of the same amount succeeds.
  const missing = await stripe.refundOutsidePencil(p.intent, 600)
  await stripe.settleRefund(earlier.id, 'failed')
  await stripe.setRefundMode(p.intent, 'canceled')
  await stripe.refundOutsidePencil(p.intent, 700)
  await stripe.setRefundMode(p.intent, 'succeeded')
  const postsBefore = (await posts(p.intent)).length

  // The owner can tell the list is incomplete because it omits a refund Pencil already recorded by id.
  await stripe.setRefundList(p.intent, { mode: 'ok', omit: [known.id] })
  const owner = await observe(p.refund(1000))

  // The charge reports an active refund Pencil has never seen. Each of the two terminal rows could cover
  // the missing amount if included in the listed total, and every refund Pencil already knows is visible.
  const charge = await p.chargeRefunded()
  const payload = JSON.parse(charge.body) as { data: { object: { amount_refunded: number } } }
  const visible = (await p.refunds()).filter(row => row.id !== missing.id).map(({ id, status, amount }) => ({ id, status, amount }))
  await stripe.setRefundList(p.intent, { mode: 'ok', omit: [missing.id] })
  const ownerWithAllKnownIds = await observe(p.refund(1000))
  const webhook = await observe(deliver(charge))

  await stripe.setRefundList(p.intent, { mode: 'ok' })
  const redelivery = await observe(deliver(charge))
  const duplicate = await observe(deliver(charge))

  const failed = await stripe.settleRefund(missing.id, 'failed')
  const failure = await stripeEvent('refund.updated', failed)
  const decrease = await observe(deliver(failure))
  const failureReplay = await observe(deliver(failure))
  const staleSuccess = await observe(deliver(await stripeEvent('refund.updated', missing)))
  const ownerRetry = await observe(p.refund(1000))
  const noExtraPosts = { before: postsBefore, after: (await posts(p.intent)).length }

  const record = {
    pending, booked, owner, ownerWithAllKnownIds, webhook, redelivery, duplicate, decrease, failureReplay, staleSuccess, ownerRetry,
    charge: { id: charge.id, amount: payload.data.object.amount_refunded, omitted: missing.id, visible },
    failed: { id: failed.id, amount: failed.amount, status: failed.status },
    knownOmittedFromOwner: known.id,
    refundPosts: noExtraPosts,
  }

  const held = settled(900, 5)
  expect(record).toMatchObject({
    pending: { response: { status: 200, posts: 1 }, totals: settled(0, 1) },
    booked: { response: { status: 200, outcome: 'applied' }, totals: settled(900, 3) },
    owner: { response: { status: 400, posts: 0 }, totals: held },
    ownerWithAllKnownIds: { response: { status: 400, posts: 0 }, totals: held },
    charge: { amount: 1900, visible: expect.arrayContaining([
      expect.objectContaining({ id: known.id, status: 'succeeded', amount: 300 }),
      expect.objectContaining({ status: 'pending', amount: 1000 }),
      expect.objectContaining({ id: earlier.id, status: 'failed', amount: 600 }),
      expect.objectContaining({ status: 'canceled', amount: 700 }),
    ]) },
    webhook: { response: { status: 400, outcome: 'refund-list-stale' }, totals: held },
    redelivery: { response: { status: 200, outcome: 'applied' }, totals: held },
    duplicate: { response: { status: 200, outcome: 'duplicate' }, totals: held },
    decrease: { response: { status: 200, outcome: 'applied' }, totals: settled(300, 5) },
    failureReplay: { response: { status: 200, outcome: 'duplicate' }, totals: settled(300, 5) },
    staleSuccess: { response: { status: 200 }, totals: settled(300, 5) },
    ownerRetry: { response: { status: 400, posts: 0 }, totals: settled(300, 5) },
    refundPosts: { after: postsBefore },
  })
  return record
}
