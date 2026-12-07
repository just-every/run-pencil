import type { PaymentRow } from './repository'
import { legacyAttempt, type RefundAttempt, type RefundEvent, type RefundOutcome, type RefundRepository, type RefundStatus } from './refund-repository'
import type { StripeRefund } from './stripe'

/** Stripe keeps an idempotency key for at least 24 hours, so Pencil resends a key only within 23. */
export const keyWindowSeconds = 23 * 3600
/** Pencil gives up on a Stripe request after 15 seconds. A key is sent again only once that request has ended. */
export const quietSeconds = 30
/** A charge.refunded event is created with the refund its request made. */
const namedRefundSeconds = 600

export const statusOf = (status: unknown): RefundStatus =>
  status === 'succeeded' || status === 'failed' || status === 'canceled' ? status : 'pending'
export const capturedAmount = (payment: PaymentRow) => payment.total ?? payment.providerAmount ?? payment.amount

/** `named` is the request a Stripe event says it came from: its idempotency key, the event's refund when the
 * event is about a refund, and the event's creation time. */
type Source = { event: RefundEvent; method?: { type?: string; last4?: string }; named?: { key: string; refundId?: string; at: number } }

/** Bring one payment's refund attempts and total in line with the complete list of its Stripe refunds.
 *
 * A listed refund settles the attempt whose key it carries, or the attempt already holding its id. A 0.7.3
 * request sent no key in metadata, so only a Stripe event naming that request ties a refund to it. Every other
 * refund counts toward the total once it has succeeded, whoever issued it.
 *
 * The list can only add evidence. An attempt with no refund of its own stays reserved whatever the list omits
 * and however long ago it was requested: no refund listed is not a refund that failed. */
export async function reconcile(repo: RefundRepository, payment: PaymentRow, refunds: StripeRefund[], source: Source) {
  const attempts = await repo.attempts(payment.responseId)
  // A complete list holds every refund Pencil already knows by id. One that does not is read again later.
  if (attempts.some(row => row.stripe_id && !refunds.some(refund => refund.id === row.stripe_id))) return { status: 400 as const, outcome: 'refund-list-stale' }
  const settled = new Map<RefundAttempt, StripeRefund>(), others: StripeRefund[] = []
  for (const refund of refunds) {
    const key = refund.metadata?.pencil_refund_attempt
    const attempt = attempts.find(row => row.stripe_id === refund.id) ?? attempts.find(row => !row.stripe_id && row.id === key && !settled.has(row))
    if (!attempt) { others.push(refund); continue }
    if (refund.amount !== attempt.amount || refund.currency !== 'usd') return { status: 400 as const, outcome: 'refund-mismatch' }
    settled.set(attempt, refund)
  }
  const named = source.named && attempts.find(row => row.id === source.named!.key && !row.stripe_id && !settled.has(row))
  if (named) {
    // A current request's refund carries its key, so the list does not show it yet. A 0.7.3 request's refund is
    // the one the event holds, or for a charge event the unkeyed refund of that amount made when the event was.
    const { refundId, at } = source.named!
    const candidates = legacyAttempt(named) ? others.filter(refund => !refund.metadata?.pencil_refund_attempt &&
      (refundId ? refund.id === refundId : refund.amount === named.amount && Math.abs(refund.created - at) <= namedRefundSeconds)) : []
    const refund = candidates.sort((a, b) => Math.abs(a.created - at) - Math.abs(b.created - at))[0]
    // Stripe redelivers the event, and the reservation stays until the list shows the refund.
    if (!refund) return { status: 400 as const, outcome: 'refund-list-stale' }
    if (refund.amount !== named.amount || refund.currency !== 'usd') return { status: 400 as const, outcome: 'refund-mismatch' }
    others.splice(others.indexOf(refund), 1)
    settled.set(named, refund)
  }
  const external = others.reduce((sum, refund) => sum + (refund.status === 'succeeded' ? refund.amount : 0), 0)
  if (!Number.isSafeInteger(external) || external > capturedAmount(payment)) return { status: 400 as const, outcome: 'invalid-refund-amount' }

  const outcomes: RefundOutcome[] = [...settled].map(([attempt, refund]) => ({ key: attempt.id, stripeId: refund.id, status: statusOf(refund.status) }))
  return { status: 200 as const, outcome: await repo.apply(payment, source.event, outcomes, { amount: external, exact: true, method: source.method }) }
}
