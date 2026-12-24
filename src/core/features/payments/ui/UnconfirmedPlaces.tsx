import { useState } from 'react'
import { formatUsd } from '../../../shared/payments'
import { shortDateTime } from '../../../shared/ui/shortDate'

export type OpenPlace = { order: string; flowId: string; form: string; placedAt: string; question: 'unconfirmed' | 'paid_without_place'; place: 'held' | 'offered_again' | 'none'
  stripe: 'no_answer' | 'paid' | 'bank' | 'free' | 'conflicting' | 'recorded'; askedAt: string | null; offeredAgainAt: string | null; attempt: number; amountCents: number }

const said: Record<OpenPlace['stripe'], string> = {
  no_answer: 'Stripe has not said whether it was paid.',
  paid: 'Stripe says that it was paid, but its signed message has not reached Pencil. The order does not count yet.',
  bank: 'Stripe says that a bank payment is on its way.',
  free: 'Stripe says that the buyer finished the checkout with nothing to pay.',
  conflicting: 'What Stripe reported does not match this order.',
  recorded: 'The payment is on record.',
}

/** Orders whose time to pay is long over without a word from Stripe. The place waits for Stripe or for the owner. */
export function UnconfirmedPlaces({ places, zone, busy, settle }: { places: OpenPlace[]; zone?: string; busy: boolean; settle: (order: string, offerAgain: boolean) => void }) {
  const [offering, setOffering] = useState<string>(), [checked, setChecked] = useState(false)
  const open = places.filter(row => row.question === 'unconfirmed')
  if (!open.length) return null
  return <section className="payments-list" aria-label="Payment not confirmed"><h2>Payment not confirmed</h2>
    <p role="alert">The time to pay for {open.length === 1 ? 'this order is' : `these ${open.length} orders is`} over, and Stripe has not confirmed how it ended. The place stays held until Stripe does, or until you offer it again. Pencil keeps asking Stripe. It records a payment only when you ask here and Stripe’s records prove it, or when Stripe’s signed message arrives.</p>
    {open.map(row => <article className="payments-row" key={row.order}><div><strong>{row.form}</strong>
      <p>Submitted {shortDateTime(row.placedAt, zone)} · {formatUsd(row.amountCents)} · <a href={`/app/flows/${encodeURIComponent(row.flowId)}/inbox?followUp=${encodeURIComponent(row.order)}`}>Open the submission</a></p>
      <p>{said[row.stripe]}{row.askedAt ? ` Last asked ${shortDateTime(row.askedAt, zone)}.` : ''}</p>
      {row.offeredAgainAt ? <p>You offered the place again {shortDateTime(row.offeredAgainAt, zone)}.</p> : null}
      <p>In Stripe, look for response <code>{row.order}</code>, attempt {row.attempt}.</p>
      {offering === row.order ? <form aria-label="Offer the place again" onSubmit={event => { event.preventDefault(); setOffering(undefined); settle(row.order, true) }}>
        <label className="payment-choice"><input type="checkbox" required checked={checked} onChange={event => setChecked(event.target.checked)} />I looked in Stripe, and nobody paid for this order</label>
        <p>If it was paid after all, two people have paid for one place, and you have to refund one of them.</p>
        <div className="payments-tools"><button className="primary-button focus-ring" disabled={busy || !checked}>Offer the place again</button><button type="button" className="secondary-button focus-ring" onClick={() => setOffering(undefined)}>Keep holding it</button></div>
      </form> : null}</div>
      <div><button type="button" className="primary-button focus-ring" disabled={busy} onClick={() => settle(row.order, false)}>{row.stripe === 'paid' ? 'Record the payment' : 'Ask Stripe again'}</button>
        {row.place === 'held' && row.stripe !== 'paid' && offering !== row.order ? <button type="button" className="quiet-button focus-ring" disabled={busy} onClick={() => { setChecked(false); setOffering(row.order) }}>Offer the place again…</button> : null}</div>
    </article>)}</section>
}
