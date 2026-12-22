import { useState } from 'react'
import { followUpMessage, type FollowUpDetail } from '../follow-up-model'
import { submissionsApi } from './client'

const permissionLabel = {
  anonymous: 'Not linked to a contact. Pencil sends no follow-up email.',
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
  return <section aria-label={item.metric ? 'Score follow-up' : 'Feedback follow-up'}>
    <h3 className="display">{item.metric ? `${item.metric.toUpperCase()} follow-up · score ${item.score}` : 'Feedback follow-up'}</h3>
    <p>Assigned to {assignee ?? 'no one'} · Due {time(item.dueAt)}</p>
    <p>{permissionLabel[item.permission]} {item.contactEmail}</p>
    {item.supportTicket && <p>With support · {item.supportTicket.url
      ? <a href={item.supportTicket.url} target="_blank" rel="noreferrer">Ticket {item.supportTicket.id}</a> : `Ticket ${item.supportTicket.id}`}
      {item.deliveryAt && ' · recorded ' + time(item.deliveryAt)} · Check the ticket before contacting the respondent. Pencil sends no follow-up email.</p>}
    {item.delivery && !item.supportTicket && <p>Follow-up email · {item.delivery}{item.deliveryAt && ' · ' + time(item.deliveryAt)}
      {item.delivery === 'accepted' && ' · The mail service accepted the message. Delivery is unconfirmed.'}
      {item.delivery === 'unknown' && ' · Check with the mail service before any further contact.'}
      {item.delivery === 'queued' && ' · Closing cancels the queued email.'}
      {item.deliveryReason === 'respondent_email_unavailable' && ' · Respondent email is unavailable. Check mail settings or review the request here.'}
      {item.deliveryReason === 'external_approval_required' && ' · This earlier request was held. Check current policy in Agents before making a new request.'}
      {item.deliveryReason === 'approval_or_authority' && ' · Check the current policy, required approvals, Pause and access in Agents.'}
      {item.deliveryReason === 'permission_or_deadline' && ' · Check permission and the deadline.'}
    </p>}
    {item.delivery === 'handoff' && !item.supportTicket && item.isAssignee && !item.closedAt && item.contactEmail && Date.parse(item.dueAt) > Date.now() &&
      <details><summary>Review the proposed email</summary><p><strong>{followUpMessage.subject}</strong></p>
        <p>{followUpMessage.body}</p><p>No email has been sent. Check permission again before contacting the respondent.</p></details>}
    {item.closedAt ? <><p>{item.contactedAt ? 'Outreach recorded' : item.delivery ? 'Closed without confirmed contact' : 'Closed without outreach'} · {time(item.closedAt)}</p><p>{item.outcome}</p></> :
      item.isAssignee ? <form onSubmit={e=>{e.preventDefault(); void close()}}>
        {item.contactEmail && <label><input type="checkbox" checked={contacted} onChange={e=>setContacted(e.target.checked)} /> I contacted the respondent</label>}
        <label className="inspector-field">Follow-up outcome<textarea className="text-area" required maxLength={2000} value={outcome} onChange={e=>setOutcome(e.target.value)} /></label>
        <button className="secondary-button focus-ring" disabled={busy || !outcome.trim()} type="submit">Record outcome and close</button>
      </form> : <p>The assigned operator can record the outcome.</p>}
    {error && <p role="alert">{error}</p>}
  </section>
}
