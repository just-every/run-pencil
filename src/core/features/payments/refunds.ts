import { ValidationError } from '../../shared/errors'
import { formatUsd } from '../../shared/payments'
import type { PaymentRow } from './repository'
import { capturedAmount, keyWindowSeconds, quietSeconds, reconcile, statusOf } from './refund-reconcile'
import { legacyAttempt, type RefundAttempt, type RefundRepository } from './refund-repository'
import type { StripeEvent } from './service'
import { StripeRequestError, type stripeClient } from './stripe'

type Client = ReturnType<typeof stripeClient>
const seconds = () => Math.floor(Date.now() / 1000)
const utc = (at: number) => new Date(at * 1000).toISOString().slice(0, 16).replace('T', ' ') + ' UTC'
/** Until this time Stripe still holds the attempt's key, so the same request can be repeated without a second refund. */
const repeatable = (attempt: RefundAttempt) => utc(attempt.created_at + keyWindowSeconds)
const unconfirmed = (attempt: RefundAttempt) => seconds() + 2 * quietSeconds >= attempt.created_at + keyWindowSeconds ? unresolved(attempt) : `Stripe did not confirm the request, so the ${formatUsd(attempt.amount)} stays reserved. Wait a minute, then request ${formatUsd(attempt.amount)} again before ${repeatable(attempt)}. Pencil repeats the same Stripe request, which cannot refund twice.`
/** Stripe has given no outcome for the request and Pencil can no longer repeat it. Nothing but Stripe's own
 * evidence about that request releases the amount, and nothing else makes another refund safe: not silence, not a
 * missing log entry, not a status code without Stripe's reason, and not time. The owner is told how to establish
 * the outcome in Stripe first. */
const unresolved = (attempt: RefundAttempt) => {
  const when = legacyAttempt(attempt) ? `by Pencil 0.7.3 before the upgrade on ${utc(attempt.created_at)}` : `on ${utc(attempt.created_at)}`
  return `Stripe has not confirmed what happened to the ${formatUsd(attempt.amount)} refund requested ${when}, and Pencil cannot safely repeat that request. Pencil keeps the amount reserved and will not send another refund for this payment. Do not refund this payment again anywhere, including the Stripe Dashboard, until Stripe has shown what that request did: Stripe can still complete it, and a second refund would return the money twice. In Stripe’s request logs, open every POST /v1/refunds entry whose idempotency key is ${attempt.id}. If an entry shows a refund, Stripe made it: Pencil records it from Stripe and nothing more is owed for that request. Another refund is safe only if every entry shows Stripe’s own error refusing the request and saying why, or if Stripe support confirms that the request made no refund and will not make one. No entry, a server error, a 409 or 429, a status code without Stripe’s reason, no refund on the payment and time passing prove nothing: ask Stripe support about that key and wait for the answer.`
}

/** A refusal that proves Stripe created no refund: Stripe's own answer to the only send of a request. A refusal
 * of a repeated send proves nothing about the first one. Stripe keeps no result for a request it refuses before
 * running it, and the key or account behind the repeat may not be the one the first send used. */
function rejected(error: unknown) {
  return error instanceof StripeRequestError && error.code !== 'idempotency_key_in_use' && [400, 401, 402, 403, 404].includes(error.status) &&
    ['invalid_request_error', 'authentication_error', 'permission_error', 'card_error'].includes(error.errorType ?? '')
}

/** Send one attempt to Stripe under its own key and record what Stripe answers. */
async function submit(repo: RefundRepository, payment: PaymentRow, attempt: RefundAttempt, stripe: Client, first: boolean) {
  const intent = payment.paymentIntentId!, key = attempt.id, amount = attempt.amount
  let refund
  try {
    refund = await stripe.refund(intent, amount, key)
  } catch (error) {
    // A rejected creation has no Refund object. Timeouts, conflicts, provider errors and any answer to a repeat are ambiguous.
    if (first && rejected(error)) {
      await repo.apply(payment, {id: key, type: 'refund.rejected', created: seconds()}, [{key, stripeId: null, status: 'failed'}])
      throw new ValidationError('Stripe rejected the refund and no money moved. Check the payment before requesting another refund.')
    }
    throw new ValidationError(unconfirmed(attempt))
  }
  if (typeof refund?.id !== 'string' || !refund.id || !Number.isSafeInteger(refund.created) || refund.amount !== amount || refund.payment_intent !== intent || refund.currency !== 'usd') {
    throw new ValidationError(unconfirmed(attempt))
  }
  const status = statusOf(refund.status)
  await repo.apply(payment, {id: key, type: 'refund.response', created: refund.created}, [{key, stripeId: refund.id, status}])
  if (status === 'failed' || status === 'canceled') throw new ValidationError(`Stripe reported that the refund ${status}. You can request another refund.`)
  return {requested: amount, status: refund.status, message: status === 'succeeded'
    ? 'Stripe confirmed the refund.' : 'Refund requested. The signed Stripe webhook confirms the refunded amount.'}
}

/** The owner's refund request.
 *
 * A refund under a new key leaves only when the payment has no unconfirmed request. An unconfirmed request is
 * first checked against Stripe's own refund list, and it closes only on what Stripe reports for that request:
 * its refund, or Stripe's refusal of its only send. While Stripe still holds its key, asking for the same amount
 * repeats that one request. After that, or with no word from Stripe on a 0.7.3 request, the amount stays
 * reserved and the owner is told how to establish the outcome in Stripe before anyone refunds the payment again.
 * Time and an empty list never release it, and a list Pencil can tell is incomplete changes nothing. */
export async function requestRefund(repo: RefundRepository, payment: PaymentRow, amount: number, stripe: Client, reload: () => Promise<PaymentRow>) {
  const open = (await repo.attempts(payment.responseId)).find(row => row.status === 'pending')
  if (open) {
    const unread = 'Pencil could not read this payment’s refunds from Stripe, so the earlier request is still unconfirmed and its amount stays reserved. Nothing was changed. Try again.'
    let refunds
    try { refunds = await stripe.refundsForIntent(payment.paymentIntentId!) }
    catch { throw new ValidationError(unread) }
    const now = seconds()
    const result = await reconcile(repo, payment, refunds, {event: {id: `reconcile:${crypto.randomUUID()}`, type: 'refund.reconciled', created: now}})
    if (result.status !== 200) throw new ValidationError(result.outcome === 'refund-list-stale' ? unread : 'Stripe’s refunds for this payment do not match Pencil’s record. Nothing was changed. Check the payment in Stripe.')
    const before = payment.refundedAmount, earlier = formatUsd(open.amount)
    payment = await reload()
    const attempt = (await repo.attempts(payment.responseId)).find(row => row.id === open.id) ?? open
    if (attempt.status === 'pending') {
      if (attempt.stripe_id) throw new ValidationError(`Stripe is still processing the ${earlier} refund already requested. Its amount stays reserved until Stripe reports the outcome.`)
      if (legacyAttempt(attempt) || now - attempt.created_at >= keyWindowSeconds) throw new ValidationError(unresolved(attempt))
      if (amount !== attempt.amount) throw new ValidationError(`An earlier request to refund ${earlier} is not yet confirmed by Stripe, so Pencil will not start another refund on this payment. Request ${earlier} again before ${repeatable(attempt)} and Pencil repeats that same Stripe request, which cannot refund twice. A different amount can be requested once Stripe confirms the outcome.`)
      if (!await repo.resend(attempt.id, now, keyWindowSeconds, quietSeconds)) throw new ValidationError(`Pencil sent the ${earlier} request to Stripe moments ago and is not sending it twice at once. Its amount stays reserved. Wait a minute, then request ${earlier} again.`)
      return submit(repo, payment, attempt, stripe, false)
    }
    if (attempt.status === 'succeeded') {
      if (amount === attempt.amount) return {requested: amount, status: 'succeeded', message: 'Stripe had already completed this refund. No second refund was issued.'}
      throw new ValidationError(`Stripe had already completed the earlier ${earlier} refund, and the payment now shows it. No new refund was issued. Request again if a further refund is still needed.`)
    }
    // Stripe reported that the earlier refund failed or was canceled, so the request has an outcome and money did not move.
    if (payment.refundedAmount !== before) throw new ValidationError(`Stripe’s refunds for this payment differ from Pencil’s record. The payment now shows ${formatUsd(payment.refundedAmount)} refunded. No new refund was issued. Request again if a further refund is still needed.`)
  }
  if (amount > capturedAmount(payment) - payment.refundedAmount) throw new ValidationError('Refund no more than the remaining captured amount.')
  const key = crypto.randomUUID(), now = seconds()
  if (!await repo.reserve(payment, amount, key, now)) {
    throw new ValidationError('Another refund request for this payment is in progress, or this payment cannot be refunded. Refresh the payment before retrying.')
  }
  return submit(repo, payment, {id: key, amount, stripe_id: null, status: 'pending', created_at: now, sent_at: now}, stripe, true)
}

export async function refundWebhook(repo: RefundRepository, payment: PaymentRow, event: StripeEvent, stripe: Client) {
  const object = event.data.object
  const attempts = await repo.attempts(payment.responseId)
  // Pencil reads Stripe's refund list for a payment once it holds any of that payment's refunds or requests.
  const tracked = attempts.length > 0 || (await repo.others(payment.responseId)).length > 0
  const requestKey = typeof event.request?.idempotency_key === 'string' ? event.request.idempotency_key : undefined
  const refundId = event.type !== 'charge.refunded' && typeof object.id === 'string' && object.id ? object.id : undefined
  // A charge event can name the request that refunded the charge. It carries no refund, so it ties none to a request.
  let named: {key: string; refundId?: string} | undefined = event.type === 'charge.refunded' && requestKey ? {key: requestKey} : undefined
  if (event.type !== 'charge.refunded') {
    const metadata = object.metadata as {pencil_refund_attempt?: unknown} | undefined
    const key = metadata?.pencil_refund_attempt ?? requestKey
    const attempt = attempts.find(row => row.stripe_id === object.id) ?? attempts.find(row => !row.stripe_id && !legacyAttempt(row) && row.id === key)
    // Stripe's creation event for a refund names the request that made it. Nothing else ties a refund to a 0.7.3
    // request, which sent its key and no metadata.
    const legacy = !attempt && event.type === 'refund.created' ? attempts.find(row => !row.stripe_id && legacyAttempt(row) && row.id === requestKey) : undefined
    if ((attempt ?? legacy) && (!refundId || object.amount !== (attempt ?? legacy)!.amount || object.currency !== 'usd')) return {status: 400 as const, outcome: 'refund-mismatch'}
    if (attempt) {
      const status = statusOf(event.type === 'refund.failed' ? 'failed' : object.status)
      return {status: 200 as const, outcome: await repo.apply(payment, event, [{key: attempt.id, stripeId: refundId!, status}])}
    }
    // The 0.7.3 request's refund may already count toward the total as one made elsewhere, so the refund list
    // moves it to the request in one step.
    if (legacy) named = {key: legacy.id, refundId}
    // A refund that has not succeeded changes nothing on a payment whose refunds Pencil has never held.
    else if (object.status !== 'succeeded' && !tracked) return {status: 200 as const, outcome: 'ignored'}
  }

  const details = object.payment_method_details as {type?: unknown; card?: {last4?: unknown}; us_bank_account?: {last4?: unknown}} | undefined
  const type = details?.type === 'card' || details?.type === 'us_bank_account' ? details.type : undefined
  const digits = type && details?.[type]?.last4
  const method = {type, last4: typeof digits === 'string' && /^\d{4}$/.test(digits) ? digits : undefined}
  const captured = capturedAmount(payment)
  const counted = event.type !== 'charge.refunded' ? undefined : object.amount_refunded ?? (object.refunded === true ? captured : undefined)
  if (event.type === 'charge.refunded' && !tracked) {
    // Pencil holds none of this payment's refunds, so the charge's own total needs no Refunds permission. It
    // names no refund and can only raise the payment's total.
    if (typeof counted !== 'number' || !Number.isSafeInteger(counted) || counted < 0 || counted > captured) {
      return {status: 400 as const, outcome: 'invalid-refund-amount'}
    }
    return {status: 200 as const, outcome: await repo.apply(payment, event, [], {chargeTotal: counted, method})}
  }
  // A charge's total can include pending refunds, and an old subscription never sends refund.created or
  // refund.failed. The refund list settles Pencil's own attempts and shows each refund made elsewhere by its id.
  let refunds
  try { refunds = await stripe.refundsForIntent(payment.paymentIntentId!) }
  catch { return {status: 400 as const, outcome: 'refund-list-unavailable'} }
  const chargeTotal = typeof counted === 'number' && Number.isSafeInteger(counted) ? counted : undefined
  return reconcile(repo, payment, refunds, {event, method, named, refundId, chargeTotal})
}
