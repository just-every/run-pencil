import { useEffect, useState } from 'react'
import { api, ApiError, type ClosedFlow } from '../../../app/api'
import type { PublicSeedConfig } from '../../../shared/config'
import { BrandIdentity, brandStyle } from '../../brand'
import { PublicClosedPage } from './PublicClosedPage'
import { RespondentFlowPage, deviceClass } from './RespondentFlowPage'

export function CompletionExperimentEntry({ config, slug, title, experimentId }: { config: PublicSeedConfig; slug: string; title: string; experimentId: string }) {
  const [session, setSession] = useState<Awaited<ReturnType<typeof api.startExperimentSession>>>()
  const [error, setError] = useState<string>()
  const [closed, setClosed] = useState<ClosedFlow>()
  const [busy, setBusy] = useState(false)
  const [hydrated, setHydrated] = useState(false)
  useEffect(() => { setHydrated(true) }, [])

  async function start() {
    setBusy(true)
    setError(undefined)
    try {
      setSession(await api.startExperimentSession(slug, experimentId, deviceClass()))
    } catch (reason) {
      if (reason instanceof ApiError && reason.closedFlow) setClosed(reason.closedFlow)
      else setError(reason instanceof Error ? reason.message : 'The form could not start.')
    } finally {
      setBusy(false)
    }
  }

  if (closed) return <PublicClosedPage config={config} flow={closed} />
  if (session) return <RespondentFlowPage config={config} slug={slug} initialFlow={session.flow} admission={{ experimentId, session }} />
  return <main className="pencil-canvas respondent-shell brand-surface" style={brandStyle(config)}>
    <article className="respondent-card respondent-note-sheet" aria-labelledby="experiment-form-title">
      <BrandIdentity config={config} />
      <h1 className="display" id="experiment-form-title">{title}</h1>
      {error ? <p className="status-note" data-tone="error" role="alert">{error}</p> : null}
      <button className="primary-button focus-ring" type="button" disabled={!hydrated || busy} onClick={() => void start()}>
        {busy ? 'Starting…' : 'Start'}
      </button>
    </article>
  </main>
}
