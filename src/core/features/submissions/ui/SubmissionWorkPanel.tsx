import { useEffect, useRef, useState } from 'react'
import { useQuietRefresh } from '../../../shared/ui/useQuietRefresh'
import type { SubmissionOperator } from '../model'
import type { FinishWork, ScheduleWork, SubmissionWork, WorkMail } from '../work-model'
import { submissionsApi } from './client'
import { WorkScheduleForm } from './WorkScheduleForm'

const stateLabels = { pending: 'Pending', approved: 'Approved', completed: 'Completed', cancelled: 'Cancelled' }
const deliveryLabels: Record<WorkMail['status'], string> = { pending: 'Scheduled', sending: 'Sending', sent: 'Sent', failed: 'Failed', unknown: 'Delivery unknown', cancelled: 'Cancelled' }

export function SubmissionWorkPanel({ flowId, responseId, operators, assignee, time, onUpdated }: {
  flowId: string; responseId: string; operators: SubmissionOperator[]; assignee?: string
  time: (value: string) => string; onUpdated: () => void
}) {
  const [work, setWork] = useState<SubmissionWork | null>()
  const [error, setError] = useState('')
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)
  const generation = useRef(0)

  async function load() {
    const current = ++generation.current
    try {
      const result = await submissionsApi.work(flowId, responseId)
      if (generation.current === current) {
        setWork(result.work)
        if (work === undefined) setError('')
      }
    } catch (failure) {
      if (generation.current === current && work === undefined) setError((failure as Error).message)
    }
  }
  useEffect(() => {
    void load()
    return () => { generation.current++ }
  }, [flowId, responseId])
  useQuietRefresh(() => { if (!busy) return load() })

  async function mutate(change: () => Promise<{ work: SubmissionWork }>) {
    generation.current++
    setBusy(true)
    setError('')
    try {
      const result = await change()
      setWork(result.work)
      setEditing(false)
      return true
    } catch (failure) {
      setError((failure as Error).message)
      return false
    } finally {
      setBusy(false)
    }
  }
  async function schedule(input: ScheduleWork) {
    if (await mutate(() => submissionsApi.scheduleWork(flowId, responseId, input))) onUpdated()
  }
  async function finish(action: FinishWork['action']) {
    if (work && await mutate(() => submissionsApi.finishWork(flowId, responseId, work.id, { action }))) onUpdated()
  }

  return <section className="submission-work" aria-labelledby="submission-work-title">
    <h3 className="display" id="submission-work-title">Approvals and handoffs</h3>
    {error && <p role="alert" className="status-note" data-tone="error">{error}</p>}
    {work === undefined && (error
      ? <button type="button" className="quiet-button focus-ring" onClick={() => { setError(''); void load() }}>Retry loading schedule</button>
      : <p role="status">Loading workflow…</p>)}
    {work && <>
      <p><strong>{work.kind === 'approval' ? 'Approval' : 'Handoff'}</strong> · <span role="status">{stateLabels[work.state]}</span></p>
      <p>Assigned to {work.assignee?.displayName ?? 'a former operator'}. Escalates to {work.escalation?.displayName ?? 'a former operator'} at <time dateTime={work.deadlineAt}>{time(work.deadlineAt)}</time>.</p>
      {work.paused && work.state === 'pending' && <p className="status-note">Email from this restored schedule is paused. Cancel this work to create a new schedule.</p>}
      <ul className="work-deliveries" aria-label="Email schedule">
        {work.deliveries.map(delivery => <li key={delivery.id}>
          {delivery.kind === 'reminder' ? 'Reminder' : 'Escalation'} · <time dateTime={delivery.dueAt}>{time(delivery.dueAt)}</time> · {work.paused && delivery.status === 'pending' ? 'Paused' : deliveryLabels[delivery.status]}
          {delivery.reason && <p className="muted">{delivery.reason}</p>}
        </li>)}
      </ul>
      {work.state === 'pending' && <div className="builder-actions">
        {work.canFinish && <button type="button" className="secondary-button focus-ring" disabled={busy} onClick={() => finish('finish')}>{work.kind === 'approval' ? 'Approve submission' : 'Complete handoff'}</button>}
        <button type="button" className="quiet-button focus-ring" disabled={busy} onClick={() => finish('cancel')}>Cancel scheduled work</button>
      </div>}
    </>}
    {work !== undefined && work?.state !== 'pending' && (editing
      ? <WorkScheduleForm operators={operators} initialAssignee={assignee} busy={busy} onSchedule={input => void schedule(input)} onCancel={() => setEditing(false)} />
      : operators.length >= 2
        ? <button type="button" className="secondary-button focus-ring" onClick={() => setEditing(true)}>Schedule work</button>
        : <p className="muted">Add another workspace operator to schedule an escalation.</p>)}
  </section>
}
