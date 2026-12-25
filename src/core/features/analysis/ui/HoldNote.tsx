import { useState } from 'react'
import { holdSentence, type HoldReason } from '../../../platform/ai/hold-words'
import { analysisApi } from './analysisApi'

/** Why Pencil's own AI stands still, and what starts it again. `onEnded` offers the way on after a Stop that disconnected the Business. */
export function HoldNote({ reasons, onEnded }: { reasons: HoldReason[]; onEnded?: () => void }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState<string>()
  const end = () => { setBusy(true); setError(undefined); analysisApi.endHold().then(() => onEnded?.()).catch(reason => setError(reason instanceof Error ? reason.message : 'AI could not be turned on again.')).finally(() => setBusy(false)) }
  return <div className="status-note" role="status" data-ai-hold style={{ marginTop: '.8rem' }}>
    <p style={{ margin: 0 }}><strong>{holdSentence(reasons)}</strong> What waits is kept and goes on once after that.</p>
    {reasons.includes('here') ? <p style={{ margin: '.6rem 0 0' }}><a className="analysis-link" href="/agents">Open the Agents page</a></p> : null}
    {reasons.includes('disconnected') && onEnded ? <button className="quiet-button focus-ring" type="button" style={{ marginTop: '.8rem' }} disabled={busy} onClick={end}>{busy ? 'Turning on…' : 'Use AI again'}</button> : null}
    {error ? <p role="alert" style={{ margin: '.6rem 0 0' }}>{error}</p> : null}
  </div>
}
