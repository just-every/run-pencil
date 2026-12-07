import type { PaymentRow } from './repository'
import { legacyAttempt, type RefundAttempt, type RefundEvent, type RefundRepository, type RefundStatus } from './refund-repository'
import type { StripeRefund } from './stripe'

/** Stripe keeps an idempotency key for at least 24 hours, so Pencil resends a key only within 23. */
export const replayWindowSeconds = 23 * 3600
/** A 0.7.3 request left before the upgrade. An hour after the upgrade it can no longer be in flight. */
export const legacyGraceSeconds = 3600

export const statusOf = (status: unknown): RefundStatus =>
  status === 'succeeded' || status === 'failed' || status === 'canceled' ? status : 'pending'
export const capturedAmount = (payment: PaymentRow) => payment.total ?? payment.providerAmount ?? payment.amount

/** `owner` marks the owner's own refund request, the only caller that may release a reservation Stripe has no record of. */
type Source = { event: RefundEvent; requestKey?: string; method?: {type?: string; last4?: string}; owner?: boolean }
export type Reconciliation = { status: 200 | 400; outcome: string; legacyFailed: boolean }

/** Bring one payment's refund attempts and total in line with the complete list of its Stripe refunds.
 *
 * A listed refund settles the attempt whose key it carries. Every other refund counts toward the total once
 * it has succeeded, whoever issued it. An unconfirmed attempt with no refund of its own stays reserved until
 * nothing can still arrive for it. A 0.7.3 request closes when the event names it, or an hour after the
 * upgrade when Stripe lists a failed refund of its amount, and never while an unkeyed refund is in progress.
 * With no such evidence, only the owner's request closes an attempt: a 0.7.3 one after that hour, a current
 * one after its key's retry window. That request tells the owner and issues nothing. */
export async function reconcile(repo: RefundRepository, payment: PaymentRow, refunds: StripeRefund[], source: Source, now: number): Promise<Reconciliation> {
  const attempts = await repo.attempts(payment.responseId)
  const settled = new Map<RefundAttempt, StripeRefund>(), others: StripeRefund[] = []
  for (const refund of refunds) {
    const key = refund.metadata?.pencil_refund_attempt
    const attempt = attempts.find(row => row.stripe_id === refund.id) ?? attempts.find(row => !row.stripe_id && row.id === key && !settled.has(row))
    if (!attempt) { others.push(refund); continue }
    if (refund.amount !== attempt.amount || refund.currency !== 'usd') return {status: 400, outcome: 'refund-mismatch', legacyFailed: false}
    settled.set(attempt, refund)
  }
  const external = others.reduce((sum, refund) => sum + (refund.status === 'succeeded' ? refund.amount : 0), 0)
  if (!Number.isSafeInteger(external) || external > capturedAmount(payment)) return {status: 400, outcome: 'invalid-refund-amount', legacyFailed: false}

  const open = attempts.find(row => row.status === 'pending' && !row.stripe_id && !settled.has(row))
  const legacy = open && legacyAttempt(open) ? others.filter(refund => refund.amount === open.amount) : []
  // The event names a request whose refund the list does not show yet. Stripe redelivers the event.
  if (source.requestKey && attempts.some(row => row.id === source.requestKey && row.status === 'pending' && !row.stripe_id &&
      !settled.has(row) && !(legacyAttempt(row) && legacy.length))) return {status: 400, outcome: 'refund-list-stale', legacyFailed: false}

  for (const [attempt, refund] of settled) {
    const status = statusOf(refund.status)
    if (attempt.stripe_id === refund.id && attempt.status === status) continue
    await repo.outcome(payment, {id: `list:${refund.id}:${status}`, type: 'refund.listed', created: refund.created}, attempt.id, refund.id, status)
  }
  const outcome = await repo.external(payment, source.event, external, source.method ?? {}, true)
  const legacyFailed = legacy.some(refund => refund.status === 'failed' || refund.status === 'canceled')
  if (open && legacyAttempt(open)) {
    const inProgress = others.some(refund => statusOf(refund.status) === 'pending')
    const upgradeSettled = now - open.created_at >= legacyGraceSeconds && (legacyFailed || source.owner === true)
    if (!inProgress && (source.requestKey === open.id || upgradeSettled)) {
      await repo.outcome(payment, {id: `closed:${open.id}`, type: 'refund.closed', created: now}, open.id, null, 'canceled')
    }
  } else if (open && source.owner && now - open.created_at >= replayWindowSeconds) {
    await repo.outcome(payment, {id: `expired:${open.id}`, type: 'refund.expired', created: now}, open.id, null, 'failed')
  }
  return {status: 200, outcome, legacyFailed}
}
