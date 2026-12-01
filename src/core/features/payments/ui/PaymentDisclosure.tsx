import { useSpanish } from '../../../shared/ui/RespondentLanguage'
import type { PublicFlow } from '../../../app/api'

/** RESP-005 before answering: a payment form names Stripe and what it receives. */
export function PaymentDisclosure({ flow }: { flow: Pick<PublicFlow, 'steps'> }) {
  const spanish = useSpanish()
  if (!flow.steps.some(step => step.kind === 'payment')) return null
  return <span data-disclosure="payment" style={{ display: 'block', marginTop: '.5rem' }}>{spanish
    ? 'El pago se realiza en la página de Stripe Checkout. Stripe recibe los artículos y los importes de tu pedido. Tus demás respuestas quedan en Pencil. Solo Stripe recibe los datos de tu tarjeta o cuenta bancaria.'
    : 'This form takes payment on Stripe Checkout, Stripe’s own page. Stripe receives your order’s items and amounts, never your other answers; card and bank details go only to Stripe.'}</span>
}
