import { useState } from 'react'
import type { FollowUpDetail } from '../follow-up-model'
import { submissionsApi } from './client'

const permissionLabel = {
  anonymous: 'Anonymous response. No contact route.',
  'opted-out': 'Respondent opted out of contact.',
  'not-granted': 'Follow-up permission was not given.',
  'no-address': 'No confirmed email address is available.',
  permitted: 'Respondent permitted email follow-up.',
}

type Props = {
  item: FollowUpDetail; assignee?: string; version: number; responseId: string; flowId: string
  time: (value: string) => string; onSaved: () => void
}

export function FollowUpOutcomeForm({ item, assignee, version, responseId, flowId, time, onSaved }: Props) {
  const [outcome, setOutcome] = useState(''), [contacted, setContacted] = useState(false)
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  async function close() {
    setBusy(true); setError('')
    try {
      await submissionsApi.recordOutcome(flowId, responseId, { outcome, contacted, version })
      onSaved()
    } catch (reason) { setError((reason as Error).message) } finally { setBusy(false) }
  }
  return <section aria-label="Score follow-up">
    <h3 className="display">{item.metric.toUpperCase()} follow-up · score {item.score}</h3>
    <p>Assigned to {assignee ?? 'no one'} · Due {time(item.dueAt)}</p>
    <p>{permissionLabel[item.permission]} {item.contactEmail}</p>
    {item.closedAt ? <><p>{item.contactedAt ? 'Outreach recorded' : 'Closed without outreach'} · {time(item.closedAt)}</p><p>{item.outcome}</p></> :
      item.isAssignee ? <form onSubmit={e=>{e.preventDefault(); void close()}}>
        {item.contactEmail && <label><input type="checkbox" checked={contacted} onChange={e=>setContacted(e.target.checked)} /> I contacted the respondent</label>}
        <label className="inspector-field">Follow-up outcome<textarea className="text-area" required maxLength={2000} value={outcome} onChange={e=>setOutcome(e.target.value)} /></label>
        <button className="secondary-button focus-ring" disabled={busy || !outcome.trim()} type="submit">Record outcome and close</button>
      </form> : <p>The assigned operator can record the outcome.</p>}
    {error && <p role="alert">{error}</p>}
  </section>
}
