import type { PaymentRow } from './repository'
import type { CheckoutSession, StripeRefund, stripeClient } from './stripe'

export type PaymentRead =
  | { kind: 'paid'; intent: string; at: number; refunds: StripeRefund[]; refundedInFull: boolean; method?: { type: 'card' | 'us_bank_account'; last4: string | null } }
  | { kind: 'failed'; intent: string; at: number }

/** PAY-001: what Stripe's own records have to say, all of it, before reading them may count like its signed event.
 * The page is the one of this attempt and names its order. One charge took exactly its total in US dollars, in the same mode,
 * and nobody disputes it. Every refund is final, and together they are what the charge says went back. The key that reads
 * this belongs to the account that made the page: Stripe shows a page to no other. Anything missing, unread or different
 * proves nothing, and the place stays as it is. */
export async function readPayment(stripe: ReturnType<typeof stripeClient>, payment: PaymentRow, page: CheckoutSession): Promise<PaymentRead | undefined> {
  const total = page.amount_total, livemode = Boolean(payment.livemode)
  if (page.id !== payment.checkoutSessionId || page.id !== payment.boundSession || page.status !== 'complete' || page.livemode !== livemode
    || page.client_reference_id !== payment.responseId || page.metadata?.pencil_response !== payment.responseId || page.metadata?.pencil_attempt !== String(payment.attempt)
    || page.currency !== 'usd' || !Number.isSafeInteger(total) || total! <= 0) return
  let intent = page.payment_intent
  if (!intent && page.subscription && page.invoice) {
    const invoice = await stripe.retrieveInvoice(page.invoice)
    if (invoice.subscription !== page.subscription || invoice.currency !== 'usd' || invoice.amount_paid !== total) return
    intent = invoice.payment_intent
  }
  if (!intent || (payment.paymentIntentId && payment.paymentIntentId !== intent)) return

  const charges = await stripe.chargesForIntent(intent)
  if (charges.some(charge => charge.livemode !== livemode || charge.currency !== 'usd' || charge.amount !== total)) return
  if (page.payment_status === 'unpaid') return !page.subscription && charges.length && charges.every(charge => charge.status === 'failed')
    ? { kind: 'failed', intent, at: Math.max(...charges.map(charge => charge.created)) } : undefined
  if (page.payment_status !== 'paid') return
  const [charge, ...others] = charges.filter(charge => charge.status !== 'failed')
  if (!charge || others.length || charge.status !== 'succeeded' || charge.paid !== true || charge.captured !== true || charge.amount_captured !== total || charge.disputed !== false) return

  const refunds = await stripe.refundsForIntent(intent)
  if (refunds.some(refund => refund.charge !== charge.id || refund.currency !== 'usd' || !['succeeded', 'failed', 'canceled'].includes(refund.status))) return
  const returned = refunds.reduce((sum, refund) => sum + (refund.status === 'succeeded' ? refund.amount : 0), 0)
  if (returned !== charge.amount_refunded || returned > total) return
  const type = charge.payment_method_details?.type, last4 = type === 'card' || type === 'us_bank_account' ? charge.payment_method_details?.[type]?.last4 : undefined
  return { kind: 'paid', intent, at: charge.created, refunds, refundedInFull: returned === total,
    ...(type === 'card' || type === 'us_bank_account' ? { method: { type, last4: /^\d{4}$/.test(last4 ?? '') ? last4! : null } } : {}) }
}
