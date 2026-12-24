import { useState } from 'react'
import { api } from '../../../app/api'
import type { PublicSeedConfig } from '../../../shared/config'
import { holdMinutes } from '../../../shared/payments'
import { validCheckoutUrl } from '../../embedding'
import { useRespondentFocus } from '../../../shared/ui/useRespondentFocus'
import { BrandIdentity, brandStyle } from '../../brand'

export function SupportCode({ code }: { code?: string }) {
  return code ? <p className="status-note">Payment support code
    <strong style={{ display: 'block', overflowWrap: 'anywhere', userSelect: 'all' }}>{code}</strong>
    {' '}Save this code for this checkout. Share only the code with the business, never your private link.</p> : null
}

const openKey = (slug: string) => `pencil:checkout:${slug}`
/** PAY-001: the unpaid checkout this browser opened last on a form with limited places, for a second tab: it goes on with it,
 * or ends it by starting another one. Only the page's own id and address stay here, and only while it can be paid. */
export function openCheckout(slug: string): { id: string; url: string } | undefined {
  try {
    const kept = JSON.parse(window.localStorage.getItem(openKey(slug)) ?? 'null') as { id: string; url: string; until: number } | null
    if (kept && kept.until > Date.now() && validCheckoutUrl(kept.url)) return { id: kept.id, url: kept.url }
    forgetOpenCheckout(slug)
  } catch { /* This browser keeps nothing. */ }
}
export function keepOpenCheckout(slug: string, checkout: { checkoutSessionId?: string; checkoutUrl?: string }) {
  try {
    if (checkout.checkoutSessionId) window.localStorage.setItem(openKey(slug), JSON.stringify({ id: checkout.checkoutSessionId, url: checkout.checkoutUrl, until: Date.now() + holdMinutes * 60_000 }))
  } catch { /* This browser keeps nothing. */ }
}
export function forgetOpenCheckout(slug: string) {
  try { window.localStorage.removeItem(openKey(slug)) } catch { /* This browser keeps nothing. */ }
}

/** left: the buyer came back over Stripe's own cancel link. placeGone: somebody else paid for the last place.
 * withoutPlace: this order is paid, and the form has no place for it. */
export function CheckoutStatus({ config, slug, token, kind, canEnd, left, placeGone, withoutPlace, supportCode, checkoutUrl, refresh }: {
  config: PublicSeedConfig; slug: string; token: string; kind: 'return' | 'reminder'
  canEnd: boolean; left?: boolean; placeGone?: boolean; withoutPlace?: boolean; supportCode?: string; checkoutUrl?: string; refresh?: () => void
}) {
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [done, setDone] = useState(false)
  useRespondentFocus(kind, true, 'checkout-title')
  const act = async (end: boolean) => {
    setBusy(true)
    try {
      if (!end) {
        const current = kind === 'return' ? await api.paymentReturn(slug, { token, outcome: 'cancel' }) : await api.resumeResponse(slug, token)
        if (current.state !== 'checkout' && current.state !== 'unconfirmed' || !current.checkoutUrl || current.checkoutUrl !== checkoutUrl) throw new Error()
        window.location.assign(current.checkoutUrl)
        return
      }
      const { state } = await api.endCheckout(slug, kind, token)
      setDone(true)
      setMessage(state === 'cancelled' || state === 'expired'
        ? 'This checkout ended unpaid. Your submitted answers are still saved.'
        : 'This checkout could not be ended. Payment activity was recorded. Do not pay again. Check with the business.')
      refresh?.()
    } catch {
      setDone(true)
      setMessage('We could not confirm the outcome. Do not pay again. Check with the business.')
    } finally { setBusy(false) }
  }
  return <main className="pencil-canvas respondent-shell brand-surface" style={brandStyle(config)}>
    <article className="respondent-card respondent-note-sheet respondent-checkout-return">
      <BrandIdentity config={config} />
      <h1 className="display" id="checkout-title" tabIndex={-1}>{checkoutUrl && !message ? 'Continue your checkout' : 'Your checkout'}</h1>
      {message ? <p role="status">{message}</p> : checkoutUrl && kind === 'return' ?
        <p role="status">Stripe reports that your last payment did not go through. Your answers are saved. You can try again with the same or another card. This checkout can be paid only once.</p> : checkoutUrl ?
        <p>Your answers are saved. Check the original order and total on Stripe before paying. If you already tried to pay, check with the business first.</p> :
        <p role="status">{withoutPlace
          ? 'Your payment arrived, but the last place was already taken. Do not pay again. The business decides whether you get a place or your money back. Contact them with this order.'
          : left && placeGone
          ? `The last place on this form is taken. Do not pay. If you already tried to pay, check with the business.${canEnd ? ' If you did not, end this checkout.' : ''}`
          : left && canEnd
            ? 'You left the payment page and no payment is recorded. If you already tried to pay, check with the business first. If you did not, end this checkout to go back to your saved answers. You can pay from there.'
            : 'Payment is unconfirmed. Do not pay again. Check with the business if you tried to pay.'}</p>}
      <SupportCode code={supportCode} />
      {!done && canEnd ? <p>Ending this checkout closes only this unpaid Stripe session. Your submitted answers stay saved. This cannot reverse a payment, cancel a subscription or withdraw a reminder.</p> : null}
      <div className="respondent-actions">
        {!done && canEnd ? <button className="secondary-button focus-ring" disabled={busy} onClick={() => void act(true)}>End this checkout</button> : null}
        {!message && checkoutUrl ? <button className="primary-button focus-ring" disabled={busy} onClick={() => void act(false)}>Return to Stripe Checkout</button> : null}
        {refresh ? <button className="primary-button focus-ring" disabled={busy} onClick={refresh}>Check payment status</button> : null}
      </div>
    </article>
  </main>
}
