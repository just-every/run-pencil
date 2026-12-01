import { useEffect, useState } from 'react'
import { api, type BuilderDraft } from '../../../app/api'
import { paymentStateOperand } from '../../../shared/answerAlerts'
import { responseEmailLimits, responseEmailOperands, responseEmailPublicationIssues, responseEmailRulesIssue, type ResponseEmailRule } from '../../../shared/responseEmails'
import { ConditionEditor, firstCondition } from '../../flows/ui'
import '../answer-alerts.css'

type Props = {
  draft: BuilderDraft
  disabled: boolean
  onDirtyChange: (dirty: boolean) => void
  onSave: (rules: ResponseEmailRule[]) => Promise<void>
}

export function ResponseEmailSettings({ draft, disabled, onDirtyChange, onSave }: Props) {
  const initial = draft.formSettings?.responseEmails ?? []
  const [rules, setRules] = useState(initial)
  const [open, setOpen] = useState(false)
  const [status, setStatus] = useState<Awaited<ReturnType<typeof api.responseEmailStatus>>>()
  const [statusError, setStatusError] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const dirty = JSON.stringify(rules) !== JSON.stringify(initial)
  useEffect(() => { onDirtyChange(dirty) }, [dirty, onDirtyChange])
  useEffect(() => () => onDirtyChange(false), [onDirtyChange])

  const refresh = async () => {
    setStatusError(false)
    try { setStatus(await api.responseEmailStatus(draft.flow.id)) }
    catch { setStatusError(true) }
  }
  const save = async () => {
    const normalized = rules.map(rule => ({ ...rule, recipients: rule.recipients.map(email => email.trim()) }))
    const issue = responseEmailRulesIssue(normalized) ?? responseEmailPublicationIssues(normalized, draft)[0]?.reason
    if (issue) { setError(issue); return }
    setSaving(true)
    setError('')
    try { await onSave(normalized) }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Response email rules could not be saved.') }
    finally { setSaving(false) }
  }
  const update = (id: string, patch: Partial<ResponseEmailRule>) => {
    setError('')
    setRules(current => current.map(rule => rule.id === id ? { ...rule, ...patch } : rule))
  }
  const busy = disabled || saving
  return <details className="response-email-settings" onToggle={event => {
    setOpen(event.currentTarget.open)
    if (event.currentTarget.open) void refresh()
  }}>
    <summary className="focus-ring">Conditional response emails</summary>
    {open && <>
      <p className="muted">Publish to apply these rules. Each address gets a confirmation request when its first response matches. Once confirmed, it receives matching responses and can unsubscribe from the rule.</p>
      {status?.failure ? <p role="status">{status.failure}</p> : null}
      {statusError ? <p role="alert">Recipient status could not load.</p> : null}
      {rules.map(rule => <ResponseEmailFields key={rule.id} draft={draft} rule={rule} busy={busy}
        supportsReplyTo={status?.supportsReplyTo ?? true} onChange={patch => update(rule.id, patch)}
        onRemove={() => { setRules(current => current.filter(item => item.id !== rule.id)); setError('') }} />)}
      <div className="builder-actions">
        <button className="secondary-button focus-ring" type="button" disabled={busy || rules.length >= responseEmailLimits.rulesPerForm}
          onClick={() => setRules(current => [...current, { id: crypto.randomUUID(), name: 'Response email', recipients: [], subject: 'New form response', body: 'A new response matched this rule.' }])}>Add response email rule</button>
        <button className="primary-button focus-ring" type="button" disabled={busy || !dirty} onClick={() => void save()}>Save response email rules</button>
      </div>
      {error ? <p role="alert">{error}</p> : null}
      {status?.recipients.length ? <ul aria-label="Published recipient status">
        {status.recipients.map(recipient => <li key={`${recipient.ruleId}:${recipient.email}`}>
          {initial.find(rule => rule.id === recipient.ruleId)?.name ?? 'Published rule'} · {recipient.email} · {recipient.consent}
          {recipient.expired ? ` · ${recipient.expired} expired` : ''}{recipient.unsuccessful ? ` · ${recipient.unsuccessful} unsuccessful` : ''}
        </li>)}
      </ul> : null}
      {draft.flow.status !== 'draft' ? <button className="quiet-button focus-ring" type="button" onClick={() => void refresh()}>Refresh recipient status</button> : null}
    </>}
  </details>
}

function ResponseEmailFields({ draft, rule, busy, supportsReplyTo, onChange, onRemove }: {
  draft: BuilderDraft; rule: ResponseEmailRule; busy: boolean; supportsReplyTo: boolean
  onChange: (patch: Partial<ResponseEmailRule>) => void; onRemove: () => void
}) {
  const [reference, setReference] = useState('')
  const operands = responseEmailOperands(draft)
  const questions = draft.steps.filter(step => step.kind === 'question')
  const extraOperands = draft.steps.some(step => step.kind === 'payment') ? [{ ...paymentStateOperand, generated: false }] : []
  const conditionDraft = extraOperands.length ? { ...draft, steps: [...draft.steps, ...extraOperands] } : draft
  return <fieldset className="quiet-panel answer-stack" disabled={busy}>
    <legend>{rule.name.trim() || 'Response email rule'}</legend>
    <label className="inspector-field">Rule name<input className="text-input" value={rule.name} maxLength={100} onChange={event => onChange({ name: event.target.value })} /></label>
    <label className="inspector-field">Recipients (comma-separated)
      <input className="text-input" type="email" multiple value={rule.recipients.join(',')}
        onChange={event => onChange({ recipients: event.target.value.split(',') })} />
    </label>
    <label className="inspector-field">Email subject<input className="text-input" value={rule.subject} maxLength={200} onChange={event => onChange({ subject: event.target.value })} /></label>
    <label className="inspector-field">Email message<textarea className="text-input" rows={4} value={rule.body} maxLength={4000} onChange={event => onChange({ body: event.target.value })} /></label>
    <div className="answer-stack">
      <label className="inspector-field">Recall value<select className="text-input" value={reference} onChange={event => setReference(event.target.value)}>
        <option value="">Choose an answer, hidden field or calculation</option>
        {operands.filter(step => step.id !== paymentStateOperand.id).map(step => <option key={step.id} value={step.id}>{step.prompt}</option>)}
      </select></label>
      <div className="builder-actions">
        <button className="quiet-button focus-ring" type="button" disabled={!reference} onClick={() => onChange({ subject: `${rule.subject} {{${reference}}}` })}>Insert into subject</button>
        <button className="quiet-button focus-ring" type="button" disabled={!reference} onClick={() => onChange({ body: `${rule.body}\n{{${reference}}}` })}>Insert into message</button>
      </div>
    </div>
    <label className="inspector-field">Reply-To<select className="text-input" value={rule.replyToStepId ?? ''} onChange={event => onChange({ replyToStepId: event.target.value || undefined })}>
      <option value="">No respondent Reply-To</option>
      {questions.filter(step => step.questionType === 'email' && !rule.withheldStepIds?.includes(step.id)).map(step => <option key={step.id} value={step.id}>{step.prompt}</option>)}
    </select></label>
    {!supportsReplyTo ? <p className="muted">The current sender does not support respondent Reply-To.</p> : null}
    {questions.length ? <details><summary>Withhold answers from this email</summary>
      {questions.map(step => <label className="toggle-row" key={step.id}>
        <input type="checkbox" checked={rule.withheldStepIds?.includes(step.id) ?? false} onChange={event => {
          const previous = rule.withheldStepIds ?? []
          onChange(event.target.checked ? { withheldStepIds: [...previous, step.id], ...(rule.replyToStepId === step.id ? { replyToStepId: undefined } : {}) }
            : { withheldStepIds: previous.filter(id => id !== step.id) })
        }} /><span>{step.prompt}</span></label>)}
    </details> : null}
    <label className="toggle-row"><input type="checkbox" checked={!!rule.condition} disabled={!operands.length} onChange={event => onChange({ condition: event.target.checked ? firstCondition(operands[0], conditionDraft) : undefined })} /><span>Send only when conditions match</span></label>
    {rule.condition ? <div className="answer-stack">
      <ConditionEditor condition={rule.condition} draft={conditionDraft} operands={[...questions, ...extraOperands]} onChange={condition => onChange({ condition })} />
      {rule.condition.kind === 'test' ? <button className="secondary-button focus-ring" type="button" onClick={() => {
        const first = rule.condition
        if (first) onChange({ condition: { kind: 'group', join: 'and', conditions: [first, firstCondition(operands[0], conditionDraft)] } })
      }}>Add another condition</button> : null}
    </div> : null}
    <button className="quiet-button focus-ring" type="button" onClick={onRemove}>Remove rule</button>
  </fieldset>
}
