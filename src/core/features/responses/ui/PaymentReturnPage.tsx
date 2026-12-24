import { useEffect, useState } from 'react'
import { api, type PaymentReturnView } from '../../../app/api'
import type { PublicSeedConfig } from '../../../shared/config'
import { useRespondentFocus } from '../../../shared/ui/useRespondentFocus'
import { BrandIdentity, brandStyle } from '../../brand'
import { CheckoutStatus, forgetOpenCheckout } from './CheckoutStatus'
import { PublicClosedPage } from './PublicClosedPage'
import { RespondentFlowPage } from './RespondentFlowPage'

export function PaymentReturnPage({ config, slug, token, outcome }: { config: PublicSeedConfig; slug: string; token: string; outcome: 'success' | 'cancel' }) {
  const [view, setView] = useState<PaymentReturnView>()
  const [error, setError] = useState<string>()
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let active = true
    setError(undefined)
    api.paymentReturn(slug, { token, outcome }).then(value => {
      if (!active) return
      if (value.state === 'completed' && value.redirectUrl) window.location.assign(value.redirectUrl)
      if (value.state !== 'unconfirmed') forgetOpenCheckout(slug)
      setView(value)
    }).catch(reason => { if (active) setError(reason instanceof Error && /do not pay again/i.test(reason.message) ? reason.message : 'Your payment status could not load. Do not pay again. Check with the business.') })
    return () => { active = false }
  }, [slug, token, outcome, attempt])
  useRespondentFocus(view?.state ?? error, Boolean(error), 'payment-return-title')
  if (view?.state === 'unconfirmed') return <CheckoutStatus config={config} slug={slug} token={token}
    kind="return" supportCode={view.supportCode} canEnd={view.canEnd} left={outcome === 'cancel'} placeGone={view.placeGone} withoutPlace={view.withoutPlace} checkoutUrl={view.checkoutUrl} refresh={() => { setView(undefined); setAttempt(value => value + 1) }} />
  if (view?.state === 'closed') return <PublicClosedPage config={config} flow={view.closedFlow} endedCheckout={{ supportCode: view.supportCode }} />
  if (view?.state === 'open') return <RespondentFlowPage key={view.sessionToken} config={config} slug={slug} initialFlow={view.flow} resume={view} payment={{ ...view.payment, supportCode: view.supportCode, notice: view.payment.state === 'expired' ? 'This checkout expired unpaid. Your answers are saved. Review them before starting a new checkout.' : 'This checkout ended unpaid. Your answers are saved. Review them before starting a new checkout.' }} />
  if (view?.state === 'completed') return <RespondentFlowPage config={config} slug={slug} initialFlow={{ ...view.flow, completedStepId: view.completionStepId }} restoredAnswers={view.answers} payment={{ ...view.payment, supportCode: view.supportCode }} />
  return <main className="pencil-canvas respondent-shell brand-surface" style={brandStyle(config)}><article className="respondent-card respondent-note-sheet"><BrandIdentity config={config} />
    <h1 className="display" id="payment-return-title" tabIndex={-1}>{outcome === 'success' ? 'Returning from Stripe' : 'Checking your checkout'}</h1>
    {error ? <><p className="status-note" data-tone="error" role="alert">{error}</p><button className="primary-button focus-ring" type="button" onClick={() => setAttempt(value => value + 1)}>Check payment status</button></> : <p role="status">Loading your response…</p>}
  </article></main>
}
