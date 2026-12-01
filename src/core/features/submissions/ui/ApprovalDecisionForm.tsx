import { useState, type FormEvent } from 'react'
import type { ApprovalDecision, ApprovalDecisionInput } from '../approvalModel'

export const decisionLabels: Record<ApprovalDecision, string> = {
  approved: 'Approved', rejected: 'Rejected', changes_requested: 'Changes requested',
}

export function ApprovalDecisionForm({ onDecide }: { onDecide: (input: ApprovalDecisionInput) => Promise<unknown> }) {
  const [decision, setDecision] = useState<ApprovalDecision>('approved')
  const [comment, setComment] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true); setError('')
    try { await onDecide({ decision, comment }) }
    catch (reason) { setError((reason as Error).message) }
    finally { setBusy(false) }
  }
  return <form className="approval-form" onSubmit={submit}>
    <label className="inspector-field">Decision
      <select className="text-input" value={decision} onChange={event => setDecision(event.target.value as ApprovalDecision)}>
        <option value="approved">Approve</option>
        <option value="rejected">Reject</option>
        <option value="changes_requested">Request changes</option>
      </select>
    </label>
    <label className="inspector-field">Comment
      <textarea className="text-area" value={comment} maxLength={2000} required onChange={event => setComment(event.target.value)} />
    </label>
    <div><button className="primary-button focus-ring" type="submit" disabled={busy || !comment.trim()}>{busy ? 'Recording…' : 'Record decision'}</button></div>
    {error ? <p className="status-note" data-tone="error" role="alert">{error}</p> : null}
  </form>
}
