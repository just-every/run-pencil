import type { D1Sql } from '../../../base/import-kit/src/d1/types'
import { NotFoundError, ValidationError } from '../../shared/errors'
import type { PaymentConnection } from '../../platform/config/connections'
import { ended, matchesSession } from './checkout'
import type { PaymentRepository, PaymentRow, ReadBy } from './repository'
import { readPayment } from './read-payment'
import type { StripeEvent } from './service'
import { stripeClient, type CheckoutSession } from './stripe'
import { answerOf, undecided } from './unconfirmed'

/** paid: Stripe says it was paid and the order now counts. unpaid: Stripe says that nobody paid, and the place is free.
 * bank: a bank payment is on its way. nothing_due: the page was finished with nothing to pay. check_stripe: Stripe says paid,
 * but its records do not prove all of it. unanswered: Stripe does not say. offered: the owner gave up the hold. */
export type PlaceOutcome = 'paid' | 'unpaid' | 'bank' | 'nothing_due' | 'check_stripe' | 'unanswered' | 'offered'
export type SettlePlace = { workspaceId: string; operatorId: string; order: string; offerAgain: boolean; guard?: D1Sql }
type Steps = {
  repository: PaymentRepository; apiOrigin: string
  connection: () => Promise<PaymentConnection | undefined>
  end: (payment: PaymentRow, guard?: D1Sql) => Promise<unknown>
  apply: (event: StripeEvent, connection: PaymentConnection, read: ReadBy) => Promise<{ outcome: string }>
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
    : !undecided(payment) ? { outcome: 'paid' as const, message: payment.state === 'refunded' ? 'This order was paid and refunded in full. Both are on record.' : 'This order is paid. The payment is on record.' } : undefined
  let payment = await load()
  const before = known(payment)
  if (before) return before
  const [open] = (await repository.openPlaces(input.workspaceId, input.order)).places
  if (!open) throw new ValidationError('Nobody has to decide about this checkout yet. Pencil asks Stripe by itself when its time is over.')

  const connection = await connect(), usable = connection && connection.secretKey.includes('_live_') === Boolean(payment.livemode) ? connection : undefined
  let session: CheckoutSession | undefined, refunded = false, refused = false
  if (usable) {
    const stripe = stripeClient(apiOrigin, usable.secretKey), id = payment.checkoutSessionId!
    if (payment.state !== 'processing') await end(payment, input.guard).catch(() => undefined)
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
      : payment.state === 'partially_refunded' ? { outcome: 'paid', message: 'Stripe says that this order was paid and refunded in part. Both are on record, and the order counts. Pencil sends no confirmation email for it, so tell the buyer yourself.' }
      : settled.outcome === 'paid' ? { outcome: 'paid', message: 'Stripe says that this order was paid. The payment is on record, and the order counts.' } : settled
    if (payment.state === 'failed' && payment.paymentIntentId) return { outcome: 'unpaid', message: 'Stripe says that the bank payment failed. The place is free.' }
  }
  if (refused) throw new ValidationError('This order or your access changed while Stripe was asked. No payment was recorded. Read it again.')
  const answer = answerOf(session) ?? open.stripe
  if (!input.offerAgain) {
    if (answer === 'paid') return { outcome: 'check_stripe', message: 'Stripe says that this checkout was paid, but its records do not prove it for this order: the charge, amount, currency, refunds or a dispute are open, unread or different. The payment was not recorded, and the place stays as it was. Look at the payment in Stripe.' }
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

  /** Records what Stripe's own records prove about the money of this page, through the same checks as its signed message.
   * True when all of it went back. Whatever they leave open is not recorded. */
  async function record(stripe: ReturnType<typeof stripeClient>, connection: PaymentConnection, page: CheckoutSession) {
    const read = await readPayment(stripe, payment, page).catch(() => undefined)
    if (!read) return false
    const refundedInFull = read.kind === 'paid' && read.refundedInFull
    if (payment.conflict) return refundedInFull
    const type = read.kind === 'paid' ? 'checkout.session.completed' : 'checkout.session.async_payment_failed'
    const { outcome } = await apply({ id: `read:${page.id}:${type}`, type, created: read.at, livemode: page.livemode, data: { object: { ...page, payment_intent: read.intent } } },
      connection, { operatorId: input.operatorId, guard: input.guard, refunds: read.kind === 'paid' ? read.refunds : [] })
    refused = outcome === 'duplicate'
    if (outcome === 'applied' && read.kind === 'paid' && read.method) await repository.recordMethod(payment.responseId, read.method.type, read.method.last4)
    return refundedInFull
  }
}
