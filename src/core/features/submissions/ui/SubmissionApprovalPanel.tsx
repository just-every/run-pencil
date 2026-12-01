import { useEffect, useState, type FormEvent } from 'react'
import type { ApprovalStep, SubmissionApprovals } from '../approvalModel'
import type { SubmissionOperator } from '../model'
import { ApprovalDecisionForm, decisionLabels } from './ApprovalDecisionForm'
import { approvalApi } from './approvalClient'

const stepLabels: Record<ApprovalStep['state'], string> = {
  ready: 'Ready to review', waiting: 'Waiting on earlier stages', unassigned: 'Needs a replacement reviewer', closed: 'Closed', decided: 'Decided',
}

export function SubmissionApprovalPanel({ flowId, responseId, operators, time }: {
  flowId: string; responseId: string; operators: SubmissionOperator[]; time: (value: string) => string
}) {
  const [review, setReview] = useState<SubmissionApprovals>()
  const [error, setError] = useState('')
  const [refresh, setRefresh] = useState(0)

  useEffect(() => {
    let active = true
    setError('')
    void approvalApi.steps(flowId, responseId).then(value => { if (active) setReview(value) }).catch(reason => { if (active) setError(reason.message) })
    return () => { active = false }
  }, [flowId, responseId, refresh])

  return <section className="approval-panel" aria-label="Approvals">
    <div className="detail-top"><h3 className="display">Approvals</h3>
      <button type="button" className="quiet-button focus-ring" onClick={() => setRefresh(value => value + 1)}>Refresh approvals</button>
    </div>
    {error ? <p className="status-note" role="alert" data-tone="error">{error}</p> : null}
    {!review && !error ? <p role="status">Loading approvals…</p> : null}
    {review?.status === 'not_routed' ? <p className="muted">No approvals were required for this submission.</p> : null}
    {review && review.status !== 'not_routed' ? <>
      <p className="status-note" role="status">{review.status === 'pending' ? 'Approval pending' : decisionLabels[review.status]}</p>
      <ol className="approval-history">
        {review.steps.map(step => <li key={step.id}>
          <p><strong>{step.reviewer}</strong> · Stage {step.stage} · {step.decision ? decisionLabels[step.decision] : stepLabels[step.state]}</p>
          {step.decidedAt ? <><time dateTime={step.decidedAt}>{time(step.decidedAt)}</time><p className="approval-comment">{step.comment}</p></> : null}
          {step.canDecide ? <ApprovalDecisionForm onDecide={async input => {
            await approvalApi.decide(flowId, responseId, step.id, input)
            setReview(await approvalApi.steps(flowId, responseId))
          }} /> : null}
          {step.canShare ? <ShareApproval flowId={flowId} responseId={responseId} stepId={step.id} time={time} /> : null}
          {step.state === 'unassigned' ? <ReplaceReviewer operators={operators} onReplace={async operatorId =>
            setReview(await approvalApi.reassign(flowId, responseId, step.id, operatorId))} /> : null}
        </li>)}
      </ol>
    </> : null}
    {review?.priorDecisions.length ? <details>
      <summary>Earlier approval decisions</summary>
      <ol className="approval-history">
        {review.priorDecisions.map(item => <li key={item.id}>
          <p><strong>{item.reviewer}</strong> · Response version {item.version} · {decisionLabels[item.decision]}</p>
          <time dateTime={item.decidedAt}>{time(item.decidedAt)}</time>
          <p className="approval-comment">{item.comment}</p>
        </li>)}
      </ol>
    </details> : null}
  </section>
}

function ReplaceReviewer({ operators, onReplace }: {
  operators: SubmissionOperator[]; onReplace: (operatorId: string) => Promise<void>
}) {
  const [operatorId, setOperatorId] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try { await onReplace(operatorId) }
    catch (reason) { setError((reason as Error).message) }
    finally { setBusy(false) }
  }
  return <form className="approval-form" onSubmit={submit}>
    <label className="inspector-field">Replacement reviewer
      <select className="text-input" required value={operatorId} onChange={event => setOperatorId(event.target.value)}>
        <option value="">Choose an operator</option>
        {operators.map(operator => <option key={operator.id} value={operator.id}>{operator.displayName}</option>)}
      </select>
    </label>
    <div><button className="secondary-button focus-ring" type="submit" disabled={busy || !operatorId}>Assign reviewer</button></div>
    {error ? <p className="status-note" role="alert" data-tone="error">{error}</p> : null}
  </form>
}

function ShareApproval({ flowId, responseId, stepId, time }: { flowId: string; responseId: string; stepId: string; time: (value: string) => string }) {
  const [link, setLink] = useState<{ url: string; expiresAt: string }>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function makeLink() {
    setBusy(true); setError('')
    try {
      const result = await approvalApi.link(flowId, responseId, stepId)
      setLink({ url: new URL(result.path, window.location.origin).href, expiresAt: result.expiresAt })
    } catch (reason) { setError((reason as Error).message) }
    finally { setBusy(false) }
  }
  return <div className="approval-form">
    <div><button className="secondary-button focus-ring" type="button" disabled={busy} onClick={() => void makeLink()}>{link ? 'Replace review link' : 'Create review link'}</button></div>
    {link ? <label className="inspector-field">Single-use review link
      <input className="text-input" readOnly value={link.url} onFocus={event => event.target.select()} />
      <span className="muted">Send this to the named reviewer. Expires {time(link.expiresAt)}. Creating a new link revokes the previous one.</span>
    </label> : null}
    {error ? <p className="status-note" role="alert" data-tone="error">{error}</p> : null}
  </div>
}
