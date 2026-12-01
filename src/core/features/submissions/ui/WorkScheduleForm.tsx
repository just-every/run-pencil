import { useState, type FormEvent } from 'react'
import type { SubmissionOperator } from '../model'
import { maxDelayMinutes, maxWorkflowReminders, type ScheduleWork } from '../work-model'

export function WorkScheduleForm({ operators, initialAssignee, busy, onSchedule, onCancel }: {
  operators: SubmissionOperator[]
  initialAssignee?: string
  busy: boolean
  onSchedule: (input: ScheduleWork) => void
  onCancel: () => void
}) {
  const [kind, setKind] = useState<ScheduleWork['kind']>('approval')
  const [assigneeId, setAssignee] = useState(initialAssignee ?? '')
  const [escalationId, setEscalation] = useState('')
  const [reminders, setReminders] = useState(['24', '48'])
  const [deadline, setDeadline] = useState('72')
  const [error, setError] = useState('')
  const maxHours = maxDelayMinutes / 60

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (new Set([...reminders, deadline].map(Number)).size !== reminders.length + 1) {
      setError('Choose different times for each reminder and the escalation.')
      return
    }
    setError('')
    onSchedule({ kind, assigneeId, escalationId, deadlineMinutes: Number(deadline) * 60,
      reminderMinutes: reminders.map(value => Number(value) * 60) })
  }

  return <form onSubmit={submit}>
    <fieldset className="work-form" disabled={busy}>
      <legend>Schedule an approval or handoff</legend>
      <label className="inspector-field">Work type
        <select className="text-input" value={kind} onChange={event => setKind(event.target.value === 'handoff' ? 'handoff' : 'approval')}>
          <option value="approval">Approval</option>
          <option value="handoff">Handoff</option>
        </select>
      </label>
      <label className="inspector-field">Send reminders to
        <select className="text-input" value={assigneeId} onChange={event => setAssignee(event.target.value)} required>
          <option value="">Choose an operator</option>
          {operators.map(operator => <option key={operator.id} value={operator.id} disabled={operator.id === escalationId}>{operator.displayName}</option>)}
        </select>
      </label>
      <label className="inspector-field">Escalate to
        <select className="text-input" value={escalationId} onChange={event => setEscalation(event.target.value)} required>
          <option value="">Choose an operator</option>
          {operators.map(operator => <option key={operator.id} value={operator.id} disabled={operator.id === assigneeId}>{operator.displayName}</option>)}
        </select>
      </label>
      <p className="muted">Enter hours from now. Email due outside workspace sending hours waits for the next opening.</p>
      {reminders.map((value, index) => <label className="inspector-field" key={index}>Reminder {index + 1} (hours)
        <input className="text-input" type="number" required min={1} max={maxHours} value={value}
          onChange={event => setReminders(reminders.map((hour, position) => index === position ? event.target.value : hour))} />
      </label>)}
      <div className="builder-actions">
        <button type="button" className="quiet-button focus-ring" disabled={reminders.length >= maxWorkflowReminders} onClick={() => setReminders([...reminders, ''])}>Add reminder</button>
        <button type="button" className="quiet-button focus-ring" disabled={reminders.length <= 1} onClick={() => setReminders(reminders.slice(0, -1))}>Remove last reminder</button>
      </div>
      <label className="inspector-field">Escalation deadline (hours)
        <input className="text-input" type="number" required min={1} max={maxHours} value={deadline} onChange={event => setDeadline(event.target.value)} />
      </label>
      {error && <p role="alert" className="status-note" data-tone="error">{error}</p>}
      <div className="builder-actions">
        <button type="submit" className="secondary-button focus-ring">Save schedule</button>
        <button type="button" className="quiet-button focus-ring" onClick={onCancel}>Close form</button>
      </div>
    </fieldset>
  </form>
}
