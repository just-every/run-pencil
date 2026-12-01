import { useEffect, useState } from 'react'
import { api } from '../../../app/api'
import { shortDateTime } from '../../../shared/ui/shortDate'

export function PartialResponses({ flowId, revisionId, timeZone }: { flowId: string; revisionId?: string; timeZone: string }) {
  const [cursors, setCursors] = useState<string[]>([])
  const [page, setPage] = useState<Awaited<ReturnType<typeof api.partialResponses>>>()
  const [error, setError] = useState<string>()
  const [retry, setRetry] = useState(0)
  const [open, setOpen] = useState<string>()
  const before = cursors.at(-1)
  useEffect(() => {
    let active = true
    setPage(undefined)
    setError(undefined)
    void api.partialResponses(flowId, revisionId, before)
      .then(value => { if (active) setPage(value) })
      .catch((reason: Error) => { if (active) setError(reason.message) })
    return () => { active = false }
  }, [flowId, revisionId, before, retry])

  return <section className="panel results-card" aria-labelledby="partial-title">
    <h2 id="partial-title" className="display">Partial responses</h2>
    <p className="muted">Answers from finished steps, saved before final submission.</p>
    {error ? <p role="alert">{error} <button type="button" className="quiet-button focus-ring" onClick={() => setRetry(value => value + 1)}>Retry</button></p> : null}
    {!page && !error ? <p role="status">Loading partial responses…</p> : null}
    {page?.items.length === 0 ? <p>No partial responses for this selection.</p> : null}
    <div className="ledger-list">
      {page?.items.map(item => <details key={item.id} className="ledger-row" open={open === item.id} onToggle={event => {
        if (event.currentTarget.open) setOpen(item.id)
        else setOpen(current => current === item.id ? undefined : current)
      }}>
        <summary className="focus-ring">
          {shortDateTime(item.updatedAt, timeZone)} · Revision {item.revisionNumber} · Last step reached · {item.lastStep}
        </summary>
        {open === item.id ? <PartialAnswers flowId={flowId} partialId={item.id} onErase={() => {
          setOpen(undefined)
          setRetry(value => value + 1)
        }} /> : null}
      </details>)}
    </div>
    {page && (before || page.next) ? <div className="builder-actions ledger-pages">
      <button type="button" className="quiet-button focus-ring" disabled={!before} onClick={() => setCursors(current => current.slice(0, -1))}>Previous partial responses</button>
      <button type="button" className="quiet-button focus-ring" disabled={!page.next} onClick={() => { if (page.next) setCursors(current => [...current, page.next!]) }}>Next partial responses</button>
    </div> : null}
  </section>
}

function PartialAnswers({ flowId, partialId, onErase }: { flowId: string; partialId: string; onErase: () => void }) {
  const [partial, setPartial] = useState<Awaited<ReturnType<typeof api.partialResponse>>>()
  const [error, setError] = useState<string>()
  const [confirming, setConfirming] = useState(false)
  const [erasing, setErasing] = useState(false)
  useEffect(() => {
    let active = true
    void api.partialResponse(flowId, partialId).then(value => { if (active) setPartial(value) })
      .catch((reason: Error) => { if (active) setError(reason.message) })
    return () => { active = false }
  }, [flowId, partialId])

  if (!partial) return error ? <p role="alert">{error}</p> : <p role="status">Loading answers…</p>
  return <>
    <dl>{partial.answers.map(answer => <div key={answer.stepId} className="ledger-answer">
      <dt><strong>{answer.prompt}</strong></dt>
      <dd style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{answer.displayValue}</dd>
    </div>)}</dl>
    <div className="builder-actions">
      <a className="secondary-button focus-ring" href={`/api/app/flows/${encodeURIComponent(flowId)}/partials/${encodeURIComponent(partialId)}?download=true`}>Export partial response JSON</a>
      <button type="button" className="quiet-button danger-quiet focus-ring" disabled={confirming} onClick={() => setConfirming(true)}>Delete partial response</button>
    </div>
    {confirming ? <div className="status-note">
      <p>Delete this partial response and its saved answers permanently?</p>
      <div className="builder-actions">
        <button type="button" className="quiet-button focus-ring" disabled={erasing} onClick={() => { setConfirming(false); setError(undefined) }}>Keep partial response</button>
        <button type="button" className="danger-button focus-ring" disabled={erasing} onClick={async () => {
          setErasing(true)
          setError(undefined)
          try { await api.erasePartialResponse(flowId, partialId); onErase() }
          catch (reason) { setError((reason as Error).message); setErasing(false) }
        }}>Confirm deletion</button>
      </div>
    </div> : null}
    {error ? <p role="alert">{error}</p> : null}
  </>
}
