import type { OrderAlert } from '../payments/admission'

/** What an owner reads about an order that somebody has to decide about, and the page where they decide. `submitted` is the
 * time of the order. */
export const orderNotices: Record<OrderAlert, { page: 'payments' | 'results'; subject: string; heading: string; action: string; body: (submitted: string) => string }> = {
  places: { page: 'payments', subject: 'paid without a place on', heading: 'Paid without a place', action: 'Sign in to refund or keep this order',
    body: submitted => `An order submitted ${submitted} was paid after the last place was gone. Nothing was refunded. Refund it on the Payments page, or set more places on the form. A confirmation email that has not gone out yet waits until the order has a place. Pencil does not write to the buyer about either, so tell them yourself.` },
  unconfirmed: { page: 'payments', subject: 'payment not confirmed on', heading: 'Payment not confirmed', action: 'Sign in to ask Stripe again or decide',
    body: submitted => `Stripe has not said whether an order submitted ${submitted} was paid. Its place stays held, so nobody else can buy it. Pencil keeps asking Stripe. On the Payments page you can ask again, or offer the place again once you have seen in Stripe that nobody paid. There may be more orders like this one. Pencil writes once a day until Stripe answers or you decide.` },
  unrecorded: { page: 'payments', subject: 'paid, but not recorded on', heading: 'Paid, but not recorded', action: 'Sign in to record the payment',
    body: submitted => `Stripe says that an order submitted ${submitted} was paid, but its signed message has not reached Pencil. The order does not count yet, and the buyer has no confirmation. Record the payment on the Payments page, or send its event to Pencil again from Stripe. Check there that the webhook of Pencil still works. There may be more orders like this one. Pencil writes once a day until the payment is recorded.` },
  review: { page: 'results', subject: 'paid, but held for review on', heading: 'Paid, but held for review', action: 'Sign in to review this order',
    body: submitted => `An order submitted ${submitted} is paid, but Pencil holds it back because of the way the form was filled in. That can happen to a real person who is quick. The buyer saw the last page of the form and gets no confirmation email while the order waits. It does not count yet. On a form with limited places its place stays held. Look at it under Quarantined responses in Results. Release it if it is from a real person. If not, refund it on the Payments page before you delete it. There may be more orders like this one. Pencil writes once a day until you decide.` },
}
