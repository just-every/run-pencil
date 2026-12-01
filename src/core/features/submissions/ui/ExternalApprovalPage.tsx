import { useState } from 'react'
import type { ApprovalDecision, ExternalApproval } from '../approvalModel'
import { ApprovalDecisionForm, decisionLabels } from './ApprovalDecisionForm'
import { approvalApi } from './approvalClient'
import './approvals.css'

export function ExternalApprovalPage({ responseId, stepId }: { responseId: string; stepId: string }) {
  const [review, setReview] = useState<ExternalApproval>()
  const [decision, setDecision] = useState<ApprovalDecision>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function open() {
    const token = window.location.hash.slice(1)
    if (!token) { setError('This approval link is unavailable.'); return }
    setBusy(true); setError('')
    try { setReview(await approvalApi.external(responseId, stepId, token)) }
    catch (reason) { setError((reason as Error).message) }
    finally { setBusy(false) }
  }

  return <main className="pencil-canvas external-approval">
    <h1 className="display">Submission review</h1>
    {decision ? <p className="status-note" role="status">Decision recorded · {decisionLabels[decision]}</p> : review ? <>
      <p>Review requested from {review.reviewer}.</p>
      {review.fields.length ? <dl className="approval-history">
        {review.fields.map(field => <div key={field.id}><dt><strong>{field.label}</strong></dt><dd>{field.answer ?? 'No answer'}</dd></div>)}
      </dl> : <p>No answers were shared for this review.</p>}
      <ApprovalDecisionForm onDecide={async input => {
        const result = await approvalApi.externalDecision(responseId, stepId, window.location.hash.slice(1), input)
        window.history.replaceState(window.history.state, '', window.location.pathname)
        setReview(undefined)
        setDecision(result.decision)
      }} />
    </> : <button className="primary-button focus-ring" type="button" disabled={busy} onClick={() => void open()}>{busy ? 'Opening…' : 'Open approval'}</button>}
    {error ? <p className="status-note" data-tone="error" role="alert">{error}</p> : null}
  </main>
}
