import { ValidationError } from '../../shared/errors'
import { formatUsd } from '../../shared/payments'
import type { PaymentRow } from './repository'
import { capturedAmount, reconcile, statusOf } from './refund-reconcile'
import { legacyAttempt, type RefundRepository } from './refund-repository'
import type { StripeEvent } from './service'
import { StripeRequestError, type stripeClient } from './stripe'

type Client = ReturnType<typeof stripeClient>
const seconds = () => Math.floor(Date.now() / 1000)
const pendingMessage = 'Stripe did not confirm the request. The amount stays reserved. Request the same amount again to resolve it; Pencil repeats the same Stripe request, so it cannot refund twice.'

/** A refusal that proves Stripe created no refund. A first request refused for its key or permissions never ran.
 * A repeated request refused that way says nothing about the original, so only a refusal of the refund itself counts. */
function rejected(error: unknown, replay: boolean) {
  return error instanceof StripeRequestError && error.code !== 'idempotency_key_in_use' &&
    (replay ? [400, 402, 404] : [400, 401, 402, 403, 404]).includes(error.status) &&
    (replay ? ['invalid_request_error', 'card_error'] : ['invalid_request_error', 'authentication_error', 'permission_error', 'card_error']).includes(error.errorType ?? '')
}

/** Send one attempt to Stripe under its own key and record what Stripe answers. */
async function submit(repo: RefundRepository, payment: PaymentRow, key: string, amount: number, stripe: Client, replay: boolean) {
  const intent = payment.paymentIntentId!
  let refund
  try {
    refund = await stripe.refund(intent, amount, key)
  } catch (error) {
    // A rejected creation has no Refund object. Timeouts, conflicts and provider errors are ambiguous.
    if (rejected(error, replay)) {
      await repo.outcome(payment, {id: key, type: 'refund.rejected', created: seconds()}, key, null, 'failed')
      throw new ValidationError('Stripe rejected the refund. Check the payment before requesting another refund.')
    }
    throw new ValidationError(pendingMessage)
  }
  if (typeof refund?.id !== 'string' || !refund.id || !Number.isSafeInteger(refund.created) || refund.amount !== amount || refund.payment_intent !== intent || refund.currency !== 'usd') {
    throw new ValidationError(pendingMessage)
  }
  const status = statusOf(refund.status)
  await repo.outcome(payment, {id: key, type: 'refund.response', created: refund.created}, key, refund.id, status)
  if (status === 'failed' || status === 'canceled') throw new ValidationError(`Stripe reported that the refund ${status}. You can request another refund.`)
  return {requested: amount, status: refund.status, message: status === 'succeeded'
    ? 'Stripe confirmed the refund.' : 'Refund requested. The signed Stripe webhook confirms the refunded amount.'}
}

/** The owner's refund request. An open reservation is first checked against Stripe's own refund list. A new
 * refund leaves only when that reservation is closed, the ledger did not change, and Stripe showed the earlier
 * refund failed. A request still inside its key's retry window is repeated under the same key for the same
 * amount. In every other case the owner is told what Pencil found and nothing new is issued. */
export async function requestRefund(repo: RefundRepository, payment: PaymentRow, amount: number, stripe: Client, reload: () => Promise<PaymentRow>) {
  const open = (await repo.attempts(payment.responseId)).find(row => row.status === 'pending')
  if (open) {
    let refunds
    try { refunds = await stripe.refundsForIntent(payment.paymentIntentId!) }
    catch { throw new ValidationError('Pencil could not read this payment’s refunds from Stripe, so the earlier request is still unconfirmed and its amount stays reserved. Try again.') }
    const now = seconds()
    const result = await reconcile(repo, payment, refunds, {event: {id: `reconcile:${crypto.randomUUID()}`, type: 'refund.reconciled', created: now}, owner: true}, now)
    if (result.status !== 200) throw new ValidationError('Stripe’s refunds for this payment do not match Pencil’s record. Nothing was changed. Check the payment in Stripe.')
    const before = payment.refundedAmount, earlier = formatUsd(open.amount)
    payment = await reload()
    const attempt = (await repo.attempts(payment.responseId)).find(row => row.id === open.id) ?? open
    if (attempt.status === 'pending') {
      if (attempt.stripe_id) throw new ValidationError(`Stripe is still processing the ${earlier} refund already requested. Its amount stays reserved until Stripe reports the outcome.`)
      if (legacyAttempt(attempt)) throw new ValidationError(`A ${earlier} refund requested before the upgrade is still unconfirmed. Its amount stays reserved for the first hour after the upgrade and while Stripe shows a refund in progress on this payment. Check the payment in Stripe, then try again.`)
      if (amount !== attempt.amount) throw new ValidationError(`An earlier request to refund ${earlier} is not yet confirmed by Stripe. Request ${earlier} again to resolve it. A different amount can be requested once Stripe confirms the outcome, or a day after that request.`)
      return submit(repo, payment, attempt.id, amount, stripe, true)
    }
    if (attempt.status === 'succeeded') {
      if (amount === attempt.amount) return {requested: amount, status: 'succeeded', message: 'Stripe had already completed this refund. No second refund was issued.'}
      throw new ValidationError(`Stripe had already completed the earlier ${earlier} refund, and the payment now shows it. No new refund was issued. Request again if a further refund is still needed.`)
    }
    if (payment.refundedAmount !== before) throw new ValidationError(`Stripe’s refunds for this payment differ from Pencil’s record. The payment now shows ${formatUsd(payment.refundedAmount)} refunded. No new refund was issued. Request again if a further refund is still needed.`)
    if (!attempt.stripe_id && !result.legacyFailed) throw new ValidationError(legacyAttempt(attempt)
      ? `Stripe has no refund still in progress for the ${earlier} request made before the upgrade, so Pencil released its reservation. The payment shows every refund Stripe has completed. No new refund was issued. Check the payment, then request again if a refund is still needed.`
      : `Stripe lists no refund for the earlier ${earlier} request, so Pencil released its reservation. No new refund was issued. Check the payment in Stripe, then request the refund again.`)
  }
  if (amount > capturedAmount(payment) - payment.refundedAmount) throw new ValidationError('Refund no more than the remaining captured amount.')
  const key = crypto.randomUUID()
  if (!await repo.reserve(payment, amount, key, seconds())) {
    throw new ValidationError('Another refund request for this payment is in progress, or this payment cannot be refunded. Refresh the payment before retrying.')
  }
  return submit(repo, payment, key, amount, stripe, false)
}

export async function refundWebhook(repo: RefundRepository, payment: PaymentRow, event: StripeEvent, stripe: Client) {
  const object = event.data.object
  const attempts = await repo.attempts(payment.responseId)
  const requestKey = typeof event.request?.idempotency_key === 'string' ? event.request.idempotency_key : undefined
  if (event.type !== 'charge.refunded') {
    const metadata = object.metadata as {pencil_refund_attempt?: unknown} | undefined
    const key = metadata?.pencil_refund_attempt ?? requestKey
    const attempt = attempts.find(row => row.id === key || row.stripe_id === object.id)
    if (attempt) {
      if (typeof object.id !== 'string' || !object.id || object.amount !== attempt.amount || object.currency !== 'usd' ||
          (attempt.stripe_id && attempt.stripe_id !== object.id)) return {status: 400 as const, outcome: 'refund-mismatch'}
      const status = statusOf(event.type === 'refund.failed' ? 'failed' : object.status)
      return {status: 200 as const, outcome: await repo.outcome(payment, event, attempt.id, object.id, status)}
    }
    // An unkeyed refund that has not succeeded changes nothing on a payment Pencil never refunded itself.
    if (object.status !== 'succeeded' && attempts.length === 0) return {status: 200 as const, outcome: 'ignored'}
  }

  const details = object.payment_method_details as {type?: unknown; card?: {last4?: unknown}; us_bank_account?: {last4?: unknown}} | undefined
  const type = details?.type === 'card' || details?.type === 'us_bank_account' ? details.type : undefined
  const digits = type && details?.[type]?.last4
  const method = {type, last4: typeof digits === 'string' && /^\d{4}$/.test(digits) ? digits : undefined}
  if (event.type === 'charge.refunded' && attempts.length === 0) {
    // No refund ever left Pencil for this payment, so the charge's own total needs no Refunds permission.
    const captured = capturedAmount(payment)
    const external = object.amount_refunded ?? (object.refunded === true ? captured : undefined)
    if (typeof external !== 'number' || !Number.isSafeInteger(external) || external < 0 || external > captured) {
      return {status: 400 as const, outcome: 'invalid-refund-amount'}
    }
    return {status: 200 as const, outcome: await repo.external(payment, event, external, method, false)}
  }
  // A charge's total can include pending refunds, and an old subscription never sends refund.created or
  // refund.failed. The refund list settles Pencil's own attempts and gives the exact amount refunded elsewhere.
  let refunds
  try { refunds = await stripe.refundsForIntent(payment.paymentIntentId!) }
  catch { return {status: 400 as const, outcome: 'refund-list-unavailable'} }
  const result = await reconcile(repo, payment, refunds, {event, requestKey, method}, seconds())
  return {status: result.status, outcome: result.outcome}
}
