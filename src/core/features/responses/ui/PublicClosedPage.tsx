import { useRespondentFocus } from '../../../shared/ui/useRespondentFocus'
import { BrandIdentity } from '../../brand'
import { formBrandStyle } from '../../brand/brand'
import { publishedThemeAssets, ThemeScreen } from '../../brand/ui/ThemeScreen'
import { useEmbedProtocol } from '../../embedding'
import { respondentTextDefaults } from '../../../shared/respondentText'
import type { ClosedFlow } from '../../../app/api'
import type { PublicSeedConfig } from '../../../shared/config'

export function PublicClosedPage({ config, flow, landing, embedded, recovery }: { recovery?: { mode: 'submission' | 'session'; busy: boolean; error?: string; onRetry: () => void }; config: PublicSeedConfig; flow: ClosedFlow; landing?: boolean; embedded?: boolean }) {
  useEmbedProtocol(!!embedded, false, config.embedHostOrigin)
  useRespondentFocus(flow.slug,true,'closed-title')
  const theme = flow.themeSnapshot
  return <main className="pencil-canvas respondent-shell brand-surface" data-state="closed" data-landing={landing ? 'true' : undefined} data-embedded={embedded ? 'true' : undefined} data-form-theme={theme ? '' : undefined} style={formBrandStyle(config, theme)}>
    {landing ? <header className="respondent-landing-header"><span className="eyebrow">{config.publicFlowBusinessName}</span><a className="secondary-button focus-ring" href="/signin">Operator sign in</a></header> : null}
    <ThemeScreen theme={theme} assets={publishedThemeAssets(flow.revisionId ?? "")} kind="completion">
    <article className="respondent-card respondent-note-sheet" aria-labelledby="closed-title">
      <BrandIdentity config={config} />
      <h1 className="display" id="closed-title" tabIndex={-1}>{flow.collectionClosed ? 'This collection link is closed.' : 'This feedback flow is closed.'}</h1>
      <p className="respondent-helper">{flow.title}</p>
      <p>{flow.message ?? (flow.collectionClosed ? 'Thank you for your interest. This collection link is no longer accepting responses.' : respondentTextDefaults.closedMessage)}</p>
      {recovery ? <section aria-label={recovery.mode === 'submission' ? 'Pending submission' : 'Response recovery'}><p>Your answers are kept privately in this tab. {recovery.mode === 'submission' ? 'Retry to check this submission.' : 'Try again to answer the current form.'}</p>{recovery.error ? <p className="status-note" data-tone="error" role="alert">{recovery.error}</p> : null}<button className="primary-button focus-ring" disabled={recovery.busy} onClick={recovery.onRetry} type="button">{recovery.busy ? 'Checking…' : recovery.mode === 'submission' ? 'Retry submission' : 'Start again'}</button></section> : null}
    </article>
    </ThemeScreen>
    {landing && config.showPoweredByCredit ? <footer className="respondent-landing-credit">Powered by {config.productName} · <a href="https://runeditrun.com">runeditrun.com</a></footer> : null}
  </main>
}
