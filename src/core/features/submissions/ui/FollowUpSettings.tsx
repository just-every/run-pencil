import { useState } from 'react'
import { scoreRanges, type FollowUpRule } from '../follow-up-model'
import type { SubmissionOptions } from '../model'
import { submissionsApi } from './client'

export function FollowUpSettings({ flowId, options, onSaved }: { flowId: string; options: SubmissionOptions; onSaved: () => void }) {
  const current = options.followUpRule
  const [metric, setMetric] = useState<FollowUpRule['metric']>(current?.metric ?? 'nps')
  const [threshold, setThreshold] = useState(String(current?.threshold ?? 6))
  const [hours, setHours] = useState(String(current?.deadlineHours ?? 24))
  const [assignee, setAssignee] = useState(current?.assigneeId ?? options.operators[0]?.id ?? '')
  const [busy, setBusy] = useState(false), [message, setMessage] = useState(''), [error, setError] = useState('')
  async function save(rule: FollowUpRule | null) {
    setBusy(true); setMessage(''); setError('')
    try {
      await submissionsApi.saveRule(flowId, rule)
      setMessage(rule ? 'Follow-up rule saved.' : 'Follow-up rule turned off.')
      onSaved()
    } catch (reason) { setError((reason as Error).message) } finally { setBusy(false) }
  }
  return <details className="custom-status">
    <summary>Low-score follow-up rule · {current ? 'On' : 'Off'}</summary>
    <p>Open one follow-up for each new released response with a matching score. For CES, lower scores mean more effort.</p>
    <p>To allow email outreach, add an optional consent question in the builder and choose “Feedback follow-up by email”.</p>
    <form className="builder-actions" onSubmit={event => {
      event.preventDefault()
      void save({ metric, threshold: Number(threshold), deadlineHours: Number(hours), assigneeId: assignee })
    }}>
      <label className="inspector-field">Score type<select className="text-input" value={metric} onChange={event => {
        const next = event.target.value as FollowUpRule['metric']
        setMetric(next); setThreshold(String(next === 'nps' ? 6 : 2))
      }}>{Object.keys(scoreRanges).map(type => <option key={type} value={type}>{type.toUpperCase()}</option>)}</select></label>
      <label className="inspector-field">Score at or below<input className="text-input" type="number" required min={scoreRanges[metric][0]} max={scoreRanges[metric][1]} value={threshold} onChange={e=>setThreshold(e.target.value)} /></label>
      <label className="inspector-field">Follow-up assignee<select className="text-input" required value={assignee} onChange={e=>setAssignee(e.target.value)}>{options.operators.map(o=><option key={o.id} value={o.id}>{o.displayName}</option>)}</select></label>
      <label className="inspector-field">Due within (hours)<input className="text-input" type="number" required min={1} max={8760} value={hours} onChange={e=>setHours(e.target.value)} /></label>
      <button className="secondary-button focus-ring" disabled={busy} type="submit">Save rule</button>
      {current && <button className="quiet-button focus-ring" disabled={busy} type="button" onClick={()=>void save(null)}>Turn off rule</button>}
    </form>
    {message && <p role="status">{message}</p>}{error && <p role="alert">{error}</p>}
  </details>
}
