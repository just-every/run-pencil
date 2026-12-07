import { ValidationError } from '../../shared/errors'
import type { PaymentRow } from './repository'
import type { RefundRepository, RefundStatus } from './refund-repository'
import type { StripeEvent } from './service'
import { StripeRequestError, type stripeClient } from './stripe'

type Client = ReturnType<typeof stripeClient>
const pendingMessage = 'Stripe did not confirm the request. Check Stripe before retrying; the refund reservation is retained to prevent a duplicate charge reversal.'
const statusOf = (status: unknown): RefundStatus =>
  status === 'succeeded' || status === 'failed' || status === 'canceled' ? status : 'pending'

export async function requestRefund(repo: RefundRepository, payment: PaymentRow, intent: string, amount: number, stripe: Client) {
  const key = crypto.randomUUID()
  if (!await repo.reserve(payment, amount, key)) {
    throw new ValidationError('A refund is already awaiting its webhook, or this payment cannot be refunded. Reconcile with Stripe before retrying.')
  }

  let refund
  try {
    refund = await stripe.refund(intent, amount, key)
  } catch (error) {
    // A rejected creation has no Refund object. Timeouts, conflicts and provider errors are ambiguous.
    if (error instanceof StripeRequestError && error.code !== 'idempotency_key_in_use' && [400, 401, 402, 403, 404].includes(error.status) &&
        ['invalid_request_error', 'authentication_error', 'permission_error', 'card_error'].includes(error.errorType ?? '')) {
      await repo.outcome(payment, {id: key, type: 'refund.rejected', created: Date.now() / 1000}, key, null, 'failed')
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

export async function refundWebhook(repo: RefundRepository, payment: PaymentRow, event: StripeEvent, stripe: Client) {
  const object = event.data.object
  const attempts = await repo.attempts(payment.responseId)
  if (event.type !== 'charge.refunded') {
    const metadata = object.metadata as {pencil_refund_attempt?: unknown} | undefined
    const key = metadata?.pencil_refund_attempt ?? event.request?.idempotency_key
    const attempt = attempts.find(row => row.id === key || row.stripe_id === object.id)
    if (attempt) {
      if (typeof object.id !== 'string' || !object.id || object.amount !== attempt.amount || object.currency !== 'usd' ||
          (attempt.stripe_id && attempt.stripe_id !== object.id)) return {status: 400 as const, outcome: 'refund-mismatch'}
      const status = statusOf(event.type === 'refund.failed' ? 'failed' : object.status)
      return {status: 200 as const, outcome: await repo.outcome(payment, event, attempt.id, object.id, status)}
    }
    if (object.status !== 'succeeded') return {status: 200 as const, outcome: 'ignored'}
  }

  const captured = payment.total ?? payment.providerAmount ?? payment.amount
  let external: unknown
  if (event.type === 'charge.refunded' && attempts.length === 0) {
    external = object.amount_refunded ?? (object.refunded === true ? captured : undefined)
  } else {
    // A charge's aggregate can include pending refunds. For tracked payments book only confirmed
    // third-party refunds here. The individual Refund object settles Pencil's own reservation.
    let refunds
    try { refunds = await stripe.refundsForIntent(payment.paymentIntentId!) }
    catch { return {status: 400 as const, outcome: 'refund-list-unavailable'} }
    const known = await repo.attempts(payment.responseId)
    const keys = new Set(known.map(row => row.id)), ids = new Set(known.map(row => row.stripe_id))
    // Old requests have no metadata. Until Stripe identifies that request, an untagged refund
    // on its charge cannot safely be distinguished from a refund issued outside Pencil.
    if (known.some(row => row.id.startsWith('pencil-refund:') && row.status === 'pending' && !row.stripe_id)) {
      return {status: 200 as const, outcome: 'awaiting-refund'}
    }
    external = refunds.reduce((sum, refund) => sum + (refund.status === 'succeeded' && !ids.has(refund.id) &&
      !keys.has(refund.metadata?.pencil_refund_attempt ?? '') ? refund.amount : 0), 0)
  }
  if (typeof external !== 'number' || !Number.isSafeInteger(external) || external < 0 || external > captured) {
    return {status: 400 as const, outcome: 'invalid-refund-amount'}
  }
  const details = object.payment_method_details as {type?: unknown; card?: {last4?: unknown}; us_bank_account?: {last4?: unknown}} | undefined
  const type = details?.type === 'card' || details?.type === 'us_bank_account' ? details.type : undefined
  const digits = type && details?.[type]?.last4
  const last4 = typeof digits === 'string' && /^\d{4}$/.test(digits) ? digits : undefined
  return {status: 200 as const, outcome: await repo.external(payment, event, external, {type, last4})}
}
