import { LinkedText } from '../../../shared/ui/LinkedText'
import { useRespondentFocus } from '../../../shared/ui/useRespondentFocus'
import { BrandIdentity } from '../../brand'
import { brandStyle } from '../../brand'
import { useEmbedProtocol } from '../../embedding'
import { respondentTextDefaults } from '../../../shared/respondentText'
import type { ClosedFlow } from '../../../app/api'
import type { PublicSeedConfig } from '../../../shared/config'
import { useEffect, useState } from 'react'
import { openCheckout, SupportCode } from './CheckoutStatus'

export function PublicClosedPage({ config, flow, landing, embedded, recovery, endedCheckout }: { endedCheckout?: { supportCode?: string }; recovery?: { mode: 'submission' | 'session'; busy: boolean; error?: string; onRetry: () => void }; config: PublicSeedConfig; flow: ClosedFlow; landing?: boolean; embedded?: boolean }) {
  useEmbedProtocol(!!embedded, false, config.embedHostOrigin)
  useRespondentFocus(flow.slug,true,'closed-title')
  const theme = brandStyle(config)
  // PAY-001: held is not closed. Whoever holds a place in this browser goes on with that checkout, everybody else tries again.
  const held = flow.held
  const [own, setOwn] = useState<string>()
  useEffect(() => { if (held && !endedCheckout) setOwn(openCheckout(flow.slug)?.url) }, [])
  return <main className="pencil-canvas respondent-shell brand-surface" data-state="closed" data-landing={landing ? 'true' : undefined} data-embedded={embedded ? 'true' : undefined} style={theme}>
    {landing ? <header className="respondent-landing-header"><span className="eyebrow">{config.publicFlowBusinessName}</span><a className="secondary-button focus-ring" href="/signin">Operator sign in</a></header> : null}
    <article className="respondent-card respondent-note-sheet" aria-labelledby="closed-title">
      <BrandIdentity config={config} />
      <h1 className="display" id="closed-title" tabIndex={-1}>{held ? held.places === 1 ? 'The last place is being paid for.' : `The last ${held.places} places are being paid for.` : flow.collectionClosed ? 'This collection link is closed.' : 'This form is closed.'}</h1>
      <p className="respondent-helper">{flow.title}</p>
      <p>{flow.message ? <LinkedText text={flow.message} recall={text => text} /> : (flow.collectionClosed ? 'Thank you for your interest. This collection link is no longer accepting responses.' : respondentTextDefaults.closedMessage)}</p>
      {endedCheckout ? <><p role="status">Your checkout ended unpaid. No payment was taken through it. Your submitted answers are still saved.</p><SupportCode code={endedCheckout.supportCode} /></> : null}
      {own ? <p>You have an unpaid checkout open in this browser. It holds a place for you.</p> : null}
      {own || (held && !recovery) ? <div className="respondent-actions">
        {held && !recovery ? <button className={`${own ? 'secondary' : 'primary'}-button focus-ring`} onClick={() => window.location.reload()} type="button">Try again</button> : null}
        {own ? <a className="primary-button focus-ring" href={own} target="_top">Continue your checkout</a> : null}
      </div> : null}
      {recovery ? <section aria-label={recovery.mode === 'submission' ? 'Pending submission' : 'Response recovery'}><p>Your answers are kept privately in this tab. {recovery.mode === 'submission' ? 'Retry to check this submission.' : 'Try again to answer the current form.'}</p>{recovery.error && recovery.error !== flow.message ? <p className="status-note" data-tone="error" role="alert">{recovery.error}</p> : null}<button className="primary-button focus-ring" disabled={recovery.busy} onClick={recovery.onRetry} type="button">{recovery.busy ? 'Checking…' : recovery.mode === 'submission' ? 'Retry submission' : 'Start again'}</button></section> : null}
    </article>
    {landing && config.showPoweredByCredit ? <footer className="respondent-landing-credit">Powered by {config.productName} · <a href="https://runeditrun.com">runeditrun.com</a></footer> : null}
  </main>
}
