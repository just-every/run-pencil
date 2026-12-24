import type { D1Sql } from '../../../base/import-kit/src/d1/types'
import { NotFoundError, ValidationError } from '../../shared/errors'
import type { PaymentConnection } from '../../platform/config/connections'
import { ended, matchesSession } from './checkout'
import type { PaymentRepository, PaymentRow } from './repository'
import { reconcile } from './refund-reconcile'
import type { StripeEvent } from './service'
import { stripeClient, type CheckoutSession } from './stripe'
import { answerOf, undecided } from './unconfirmed'

/** paid: Stripe says it was paid and the order now counts. unpaid: Stripe says that nobody paid, and the place is free.
 * bank: a bank payment is on its way. nothing_due: the page was finished with nothing to pay. check_stripe: Stripe says paid,
 * but not what was ordered. unanswered: Stripe does not say. offered: the owner gave up the hold. */
export type PlaceOutcome = 'paid' | 'unpaid' | 'bank' | 'nothing_due' | 'check_stripe' | 'unanswered' | 'offered'
export type SettlePlace = { workspaceId: string; operatorId: string; order: string; offerAgain: boolean; guard?: D1Sql }
type Steps = {
  repository: PaymentRepository; apiOrigin: string
  connection: () => Promise<PaymentConnection | undefined>
  end: (payment: PaymentRow) => Promise<unknown>
  apply: (event: StripeEvent, connection: PaymentConnection) => Promise<{ outcome: string }>
}

/** The answer to an order whose checkout is long over without a word from Stripe. Stripe is always asked first, about this
 * one page, and only its own answer records a payment or an unpaid end. The owner can offer the place again while Stripe
 * still says neither. Nothing is charged, refunded or sent from here. */
export async function settlePlace({ repository, apiOrigin, connection: connect, end, apply }: Steps, input: SettlePlace): Promise<{ outcome: PlaceOutcome; message: string }> {
  const load = async () => {
    const payment = await repository.inWorkspace(input.workspaceId, input.order)
    if (!payment) throw new NotFoundError('This order is not available.')
    return payment
  }
  const known = (payment: PaymentRow) => ended(payment)
    ? { outcome: 'unpaid' as const, message: 'Stripe confirmed that nobody paid. The place is free, and the buyer keeps their answers.' }
    : !undecided(payment) ? { outcome: 'paid' as const, message: 'This order is paid. The payment is on record.' } : undefined
  let payment = await load()
  const before = known(payment)
  if (before) return before
  const [open] = (await repository.openPlaces(input.workspaceId, input.order)).places
  if (!open) throw new ValidationError('Nobody has to decide about this checkout yet. Pencil asks Stripe by itself when its time is over.')

  const connection = await connect(), usable = connection && connection.secretKey.includes('_live_') === Boolean(payment.livemode) ? connection : undefined
  let session: CheckoutSession | undefined, refunded = false
  if (usable) {
    const stripe = stripeClient(apiOrigin, usable.secretKey), id = payment.checkoutSessionId!
    if (payment.state !== 'processing') await end(payment).catch(() => undefined)
    payment = await load()
    const now = known(payment)
    if (now) return now
    session = await stripe.retrieveCheckoutSession(id).catch(() => undefined)
    if (session && (session.id !== id || !matchesSession(session, payment))) session = undefined
    await repository.recordAnswer(payment, answerOf(session))
    if (answerOf(session) === 'paid' || answerOf(session) === 'bank') refunded = await record(stripe, usable, session!)
    payment = await load()
    const settled = known(payment)
    if (settled) return payment.state === 'refunded' ? { outcome: 'paid', message: 'Stripe says that this order was paid and refunded in full. Both are on record, and the place is free.' }
      : settled.outcome === 'paid' && refunded && payment.state === 'paid' ? { outcome: 'paid', message: 'Stripe says that this order was paid and refunded in full. Pencil recorded the payment, but could not read the refund yet. Compare with Stripe on the Payments page.' }
      : settled.outcome === 'paid' ? { outcome: 'paid', message: 'Stripe says that this order was paid. The payment is on record, and the order counts.' } : settled
    if (payment.state === 'failed' && payment.paymentIntentId) return { outcome: 'unpaid', message: 'Stripe says that the bank payment failed. The place is free.' }
  }
  const answer = answerOf(session) ?? open.stripe
  if (!input.offerAgain) {
    if (answer === 'paid') return { outcome: 'check_stripe', message: 'Stripe says that this checkout was paid, but the payment could not be read in full or does not match the order. The place stays theirs. Compare the payment in Stripe.' }
    if (answer === 'bank') return { outcome: 'bank', message: 'Stripe says that a bank payment is on its way. This can take several days. The place stays held.' }
    if (answer === 'free') return { outcome: 'nothing_due', message: 'Stripe says that the buyer finished this checkout with nothing to pay. Pencil records no payment for it. The place stays held until you offer it again.' }
    return { outcome: 'unanswered', message: `Stripe did not say how this checkout ended. ${open.place === 'held' ? 'The place stays held.' : 'You already offered the place again.'} Nothing was changed.` }
  }
  if (open.place === 'offered_again') return { outcome: 'offered', message: 'The place was already offered again.' }
  if (answer === 'paid' && !refunded) throw new ValidationError('Stripe says that this checkout was paid, so its place is not offered again. If the buyer should not have it, refund the payment in Stripe first.')
  if (open.payableUntil && Date.parse(open.payableUntil) > Date.now()) throw new ValidationError('Somebody can still pay on this page, so its place is not offered again yet. Try again when its time is over.')
  if (!await repository.offerAgain(payment, input.operatorId, refunded, input.guard)) {
    const latest = known(await load())
    if (latest) return latest
    if ((await repository.openPlaces(input.workspaceId, input.order)).places[0]?.place === 'offered_again') return { outcome: 'offered', message: 'The place was already offered again.' }
    throw new ValidationError('This order changed at the same moment. Read it again.')
  }
  return { outcome: 'offered', message: 'The place is offered again. Whether the buyer paid is still open: if Stripe reports a payment later, the order counts, and you are told if there is no place left for it.' }

  /** Records what Stripe itself says about the money of this page, through the same checks as its signed message. True when
   * all of it went back. A payment that does not match the order is never recorded. */
  async function record(stripe: ReturnType<typeof stripeClient>, connection: PaymentConnection, page: CheckoutSession) {
    const facts = page as CheckoutSession & { invoice?: unknown }
    const intent = page.payment_intent ?? (typeof facts.invoice === 'string' ? await stripe.retrieveInvoice(facts.invoice).then(invoice => invoice.payment_intent, () => null) : null)
    const charges = intent ? await stripe.chargesForIntent(intent).catch(() => []) : []
    const settle = (type: string, created: number) => apply({ id: `read:${page.id}:${type}`, type, created, livemode: page.livemode, data: { object: { ...page, payment_intent: intent } } }, connection)
    if (page.payment_status === 'unpaid') {
      if (charges.length && charges.every(charge => charge.status === 'failed')) await settle('checkout.session.async_payment_failed', charges[0].created)
      return false
    }
    const charge = charges.find(row => row.status === 'succeeded' && row.paid && row.captured && row.livemode === page.livemode && row.currency === 'usd' && row.amount_captured === page.amount_total)
    if (!charge) return false
    const { outcome } = await settle('checkout.session.completed', charge.created)
    if (outcome === 'applied') {
      const method = charge.payment_method_details, type = method?.type
      if (type === 'card' || type === 'us_bank_account') await repository.recordMethod(payment.responseId, type, method?.[type]?.last4 ?? null)
      if (charge.amount_refunded) await reconcile(repository.refunds, await load(), stripe, { event: { id: `reconcile:${crypto.randomUUID()}`, type: 'refund.reconciled', created: Math.floor(Date.now() / 1000) } }).catch(() => undefined)
    }
    return charge.amount_refunded >= charge.amount_captured
  }
}
