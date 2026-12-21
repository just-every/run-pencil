import { PencilError } from '../../shared/errors'
import { validCheckoutUrl } from '../embedding'
import type { PaymentRow } from './repository'
import type { CheckoutSession } from './stripe'

export class CheckoutUnconfirmed extends PencilError {
  constructor(readonly supportCode?: string) {
    super('CHECKOUT_UNCONFIRMED',
      'We could not confirm this checkout. Do not pay again. Check this same order or contact the business before making another payment.')
  }
}
export const uncertainCheckout = (code?: string | null) => new CheckoutUnconfirmed(code ?? undefined)

export const settled = (p: PaymentRow) => ['paid', 'processing', 'partially_refunded', 'refunded'].includes(p.state)
export const validSessionId = (value: unknown): value is string => typeof value === 'string' && /^cs_[a-zA-Z0-9_-]{1,252}$/.test(value)
const bound = (p: PaymentRow) => validSessionId(p.checkoutSessionId) && p.boundSession === p.checkoutSessionId
export const ended = (p: PaymentRow) => (p.state === 'expired' || p.state === 'cancelled')
  && !p.unresolved && !!p.endedAt && bound(p) && !p.paymentIntentId && !p.conflict
export const canEnd = (p: PaymentRow) => !p.unresolved && bound(p) && !p.paymentIntentId && !p.conflict && !settled(p) && !ended(p)

export function checkoutUrl(url: unknown, origin: string): url is string {
  if (validCheckoutUrl(url)) return true
  // The existing development-only Stripe receiver serves its own hosted page.
  return typeof url === 'string' && origin.startsWith('http://127.0.0.1:') && url.startsWith(origin + '/')
}

export function matchesSession(session: CheckoutSession, payment: PaymentRow) {
  return validSessionId(session?.id)
    && session.livemode === Boolean(payment.livemode)
    && (session.client_reference_id == null || session.client_reference_id === payment.responseId)
    && (session.metadata?.pencil_response === undefined || session.metadata.pencil_response === payment.responseId)
    && (session.metadata?.pencil_attempt === undefined || session.metadata.pencil_attempt === String(payment.attempt))
}
