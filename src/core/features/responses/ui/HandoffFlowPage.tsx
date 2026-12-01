import { useEffect, useState } from 'react'
import { api, type HandoffResponseState } from '../../../app/api'
import type { PublicSeedConfig } from '../../../shared/config'
import { useRespondentFocus } from '../../../shared/ui/useRespondentFocus'
import { BrandIdentity, brandStyle } from '../../brand'
import { RespondentFlowPage } from './RespondentFlowPage'

export function HandoffFlowPage({ config, slug }: { config: PublicSeedConfig; slug: string }) {
  const [result, setResult] = useState<HandoffResponseState>()
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let loadVersion = 0
    const load = () => {
      const version = ++loadVersion
      const token = window.location.hash.slice(1)
      setResult(undefined)
      setError('')
      if (!/^[a-f0-9]{64}$/.test(token)) { setResult({ state: 'unavailable' }); return }
      api.openHandoff(slug, token).then(value => {
        if (version === loadVersion) setResult(value)
      }).catch((reason: unknown) => {
        if (version === loadVersion) setError(reason instanceof Error ? reason.message : 'The second section could not load.')
      })
    }
    load()
    window.addEventListener('hashchange', load)
    return () => { loadVersion++; window.removeEventListener('hashchange', load) }
  }, [slug, attempt])
  useRespondentFocus(result?.state ?? error, !!error || !!result && result.state !== 'open', 'handoff-title')
  if (result?.state === 'open') return <RespondentFlowPage key={result.sessionId} config={config} slug={slug}
    initialFlow={result.flow} resume={result} sharedAnswers={result.sharedAnswers} />

  const title = result?.state === 'completed' ? 'This response is complete.' : result?.state === 'unavailable' ? 'This continuation link is no longer available.' : 'Second section'
  return <main className="pencil-canvas respondent-shell brand-surface" style={brandStyle(config)}>
    <article className="respondent-card respondent-note-sheet">
      <BrandIdentity config={config} />
      <h1 className="display" id="handoff-title" tabIndex={-1}>{title}</h1>
      {error ? <><p className="status-note" data-tone="error" role="alert">{error}</p>
        <button className="primary-button focus-ring" type="button" onClick={() => setAttempt(value => value + 1)}>Try again</button></>
        : !result ? <p role="status">Loading the second section…</p> : null}
    </article>
  </main>
}
