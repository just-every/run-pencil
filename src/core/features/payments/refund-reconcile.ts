import type { PaymentRow } from './repository'
import { legacyAttempt, type RefundAttempt, type RefundEvent, type RefundOutcome, type RefundRepository, type RefundStatus } from './refund-repository'
import type { StripeRefund, stripeClient } from './stripe'

/** Stripe keeps an idempotency key for at least 24 hours, so Pencil resends a key only within 23. */
export const keyWindowSeconds = 23 * 3600
/** Pencil gives up on a Stripe request after 15 seconds. A key is sent again only once that request has ended. */
export const quietSeconds = 30

export const statusOf = (status: unknown): RefundStatus =>
  status === 'succeeded' || status === 'failed' || status === 'canceled' ? status : 'pending'
export const capturedAmount = (payment: PaymentRow) => payment.total ?? payment.providerAmount ?? payment.amount

/** What the Stripe event behind a read says for itself, beyond the list.
 * `refundId` is the refund a refund event is about. `chargeTotal` is the pending and succeeded refunds a charge
 * event counted when it was made. `named` is the request an event says it came from, by idempotency key, with the
 * refund that request created when the event is that refund's creation. */
type Source = { event: RefundEvent; method?: { type?: string; last4?: string }; refundId?: string; chargeTotal?: number; named?: { key: string; refundId?: string } }

const stale = { status: 400 as const, outcome: 'refund-list-stale' }
const mismatch = { status: 400 as const, outcome: 'refund-mismatch' }

/** Bring one payment's refund attempts and total in line with Stripe's list of its refunds.
 *
 * A listed refund settles the attempt whose key it carries, or the attempt already holding its id. A 0.7.3
 * request sent no key in metadata, so one thing ties a refund to it: Stripe's creation event for that refund,
 * naming the request's key. A refund of the same amount made at the same time is not that evidence, and neither
 * is a charge event that names the request without saying which refund it made. Every other refund is recorded
 * by its own id and counts toward the total while its status is succeeded.
 *
 * The list can only add evidence. An attempt with no refund of its own stays reserved whatever the list omits
 * and however long ago it was requested: no refund listed is not a refund that failed. A list that lacks a
 * refund Pencil holds by id, the refund the event is about, or part of the amount a charge event counted is
 * incomplete, and nothing is taken from it. The amount counted for refunds made elsewhere falls only when a
 * listed refund Pencil had counted by id has itself failed or been canceled, or moves to the request that made it. */
export async function reconcile(repo: RefundRepository, payment: PaymentRow, stripe: ReturnType<typeof stripeClient>, source: Source) {
  const intent = payment.paymentIntentId!
  let refunds: StripeRefund[], currentTotal: number | undefined
  try {
    refunds = await stripe.refundsForIntent(intent)
    // Owner reads and refund events carry no charge total. Check a nonempty list against the charge it identifies.
    if (source.chargeTotal === undefined && refunds.length) {
      const charge = refunds[0].charge
      if (!charge || refunds.some(refund => refund.charge !== charge)) return mismatch
      currentTotal = await stripe.chargeRefunded(charge, intent)
    }
  } catch { return { status: 400 as const, outcome: 'refund-list-unavailable' } }
  const attempts = await repo.attempts(payment.responseId), known = await repo.others(payment.responseId)
  const expected = [...attempts.map(row => row.stripe_id), ...known.map(row => row.stripe_id), source.refundId]
  if (expected.some(id => id && !refunds.some(refund => refund.id === id))) return stale
  const chargeRefunded = refunds.filter(refund => refund.status === 'pending' || refund.status === 'succeeded')
    .reduce((sum, refund) => sum + refund.amount, 0)
  if (currentTotal !== undefined && chargeRefunded !== currentTotal) return stale
  // A signed charge event may predate refunds already present in the list.
  if (source.chargeTotal !== undefined && chargeRefunded < source.chargeTotal) return stale
  const settled = new Map<RefundAttempt, StripeRefund>(), others: StripeRefund[] = []
  for (const refund of refunds) {
    const key = refund.metadata?.pencil_refund_attempt
    const attempt = attempts.find(row => row.stripe_id === refund.id) ??
      attempts.find(row => !row.stripe_id && !legacyAttempt(row) && row.id === key && !settled.has(row))
    if (!attempt) { others.push(refund); continue }
    if (refund.amount !== attempt.amount || refund.currency !== 'usd') return mismatch
    settled.set(attempt, refund)
  }
  const named = source.named && attempts.find(row => row.id === source.named!.key && !row.stripe_id && !settled.has(row))
  if (named && !legacyAttempt(named)) {
    // A current request's refund carries its key, so the list does not show it yet. Stripe redelivers the event.
    return stale
  }
  if (named && source.named!.refundId) {
    const refund = others.find(row => row.id === source.named!.refundId)
    if (!refund || refund.amount !== named.amount || refund.currency !== 'usd') return mismatch
    others.splice(others.indexOf(refund), 1)
    settled.set(named, refund)
  }
  if (others.some(refund => known.some(row => row.stripe_id === refund.id && row.amount !== refund.amount))) return mismatch
  const external = others.reduce((sum, refund) => sum + (refund.status === 'succeeded' ? refund.amount : 0), 0)
  if (!Number.isSafeInteger(external) || external > capturedAmount(payment)) return { status: 400 as const, outcome: 'invalid-refund-amount' }

  const outcomes: RefundOutcome[] = [...settled].map(([attempt, refund]) => ({ key: attempt.id, stripeId: refund.id, status: statusOf(refund.status) }))
  // Only a refund Pencil has not recorded, or whose status has changed, has anything to write.
  const listed = others.map(refund => ({ stripe_id: refund.id, amount: refund.amount, status: statusOf(refund.status) }))
    .filter(refund => !known.some(row => row.stripe_id === refund.stripe_id && row.status === refund.status))
  return { status: 200 as const, outcome: await repo.apply(payment, source.event, outcomes, { listed, method: source.method }) }
}
