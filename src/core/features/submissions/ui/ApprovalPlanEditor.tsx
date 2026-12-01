import { useState, type FormEvent } from 'react'
import { approvalConditionType, type ApprovalPlan, type ApprovalStepInput } from '../approvalModel'
import type { SubmissionOperator } from '../model'
import { approvalApi } from './approvalClient'

type DraftStep = { key: number; value: ApprovalStepInput }
type Condition = NonNullable<ApprovalStepInput['condition']>
const comparisons: Record<Condition['comparison'], string> = {
  equals: 'Equals', greater_than: 'Greater than', at_least: 'At least', less_than: 'Less than', at_most: 'At most',
}

export function ApprovalPlanEditor({ flowId, operators }: { flowId: string; operators: SubmissionOperator[] }) {
  const [plan, setPlan] = useState<ApprovalPlan>()
  const [steps, setSteps] = useState<DraftStep[]>([])
  const [nextKey, setNextKey] = useState(0)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)

  async function load() {
    setBusy(true); setError(''); setNotice('')
    try {
      const saved = await approvalApi.plan(flowId)
      setPlan(saved)
      setSteps(saved.steps.map((value, key) => ({ key, value })))
      setNextKey(saved.steps.length)
    } catch (reason) { setError((reason as Error).message) }
    finally { setBusy(false) }
  }
  async function save(event: FormEvent) {
    event.preventDefault()
    if (!plan) return
    setBusy(true); setError(''); setNotice('')
    try {
      const saved = await approvalApi.save(flowId, { version: plan.version, steps: steps.map(step => step.value), notifyRespondent: plan.notifyRespondent })
      setPlan(saved)
      setNotice(saved.steps.length ? 'Approval workflow saved.' : 'Approvals are off for new submissions.')
    } catch (reason) { setError((reason as Error).message) }
    finally { setBusy(false) }
  }
  return <details className="custom-status approval-settings" onToggle={event => {
    if (event.currentTarget.open && !plan && !busy) void load()
  }}>
    <summary>Approval workflow</summary>
    {busy && !plan ? <p role="status">Loading approval workflow…</p> : null}
    {error ? <p className="status-note" data-tone="error" role="alert">{error} <button type="button" className="quiet-button focus-ring" disabled={busy} onClick={() => void load()}>Reload workflow</button></p> : null}
    {notice ? <p className="status-note" role="status">{notice}</p> : null}
    {plan ? <form className="approval-form" onSubmit={save}>
      <p className="muted">New submissions follow the stages in order. Reviewers in the same stage can decide in parallel. A rejection or request for changes stops the workflow.</p>
      {steps.map(({ key, value }, index) => <ApprovalStepEditor key={key} index={index} step={value} fields={plan.fields} operators={operators}
        onChange={value => setSteps(previous => previous.map(step => step.key === key ? { key, value } : step))}
        onRemove={() => setSteps(previous => previous.filter(step => step.key !== key))} />)}
      <label className="approval-notice-option"><input type="checkbox" checked={plan.notifyRespondent}
        onChange={event => setPlan({ ...plan, notifyRespondent: event.target.checked })} /> Email the final outcome to the respondent when a response confirmation was delivered</label>
      <div className="builder-actions">
        <button className="secondary-button focus-ring" type="button" disabled={busy || steps.length === 16} onClick={() => {
          const stage = Math.min(8, Math.max(0, ...steps.map(step => step.value.stage)) + 1)
          setSteps([...steps, { key: nextKey, value: { stage, reviewer: { kind: 'operator', operatorId: '' } } }])
          setNextKey(nextKey + 1); setNotice('')
        }}>Add reviewer</button>
        <button className="primary-button focus-ring" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save workflow'}</button>
      </div>
    </form> : null}
  </details>
}

function ApprovalStepEditor({ index, step, fields, operators, onChange, onRemove }: {
  index: number; step: ApprovalStepInput; fields: ApprovalPlan['fields']; operators: SubmissionOperator[]
  onChange: (value: ApprovalStepInput) => void; onRemove: () => void
}) {
  const { reviewer, condition } = step
  const conditionType = (id: string) => approvalConditionType(fields.find(field => field.id === id)?.questionType ?? '')
  const numeric = condition && conditionType(condition.fieldId) === 'number'
  const boolean = condition && conditionType(condition.fieldId) === 'boolean'
  const currency = fields.find(field => field.id === condition?.fieldId)?.questionType === 'currency'
  const missingCondition = condition && !conditionType(condition.fieldId)
  const missingSharedFields = reviewer.kind === 'external' ? reviewer.allowedFields.filter(id => !fields.some(field => field.id === id)) : []
  function changeCondition(fieldId: string) {
    const type = conditionType(fieldId)
    const value = type === 'boolean' ? true : type === 'number' ? 0 : ''
    onChange({ ...step, condition: fieldId ? { fieldId, comparison: 'equals', value } : undefined })
  }
  return <fieldset className="approval-step">
    <legend>Reviewer {index + 1}</legend>
    <div className="approval-fields">
      <label className="inspector-field">Stage
        <input className="text-input" type="number" min={1} max={8} required value={step.stage} onChange={event => onChange({ ...step, stage: Number(event.target.value) })} />
      </label>
      <label className="inspector-field">Reviewer type
        <select className="text-input" value={reviewer.kind} onChange={event => onChange({ ...step, reviewer: event.target.value === 'external' ?
          { kind: 'external', name: '', allowedFields: [] } : { kind: 'operator', operatorId: '' } })}>
          <option value="operator">Workspace operator</option>
          <option value="external">External reviewer</option>
        </select>
      </label>
      {reviewer.kind === 'operator' ? <label className="inspector-field">Operator
        <select className="text-input" required value={reviewer.operatorId} onChange={event => onChange({ ...step, reviewer: { ...reviewer, operatorId: event.target.value } })}>
          <option value="">Choose an operator</option>
          {reviewer.operatorId && !operators.some(operator => operator.id === reviewer.operatorId) ?
            <option value={reviewer.operatorId} disabled>Former operator</option> : null}
          {operators.map(operator => <option key={operator.id} value={operator.id}>{operator.displayName}</option>)}
        </select>
      </label> : <label className="inspector-field">External reviewer name
        <input className="text-input" maxLength={100} required value={reviewer.name} onChange={event => onChange({ ...step, reviewer: { ...reviewer, name: event.target.value } })} />
      </label>}
    </div>
    {reviewer.kind === 'external' ? <fieldset className="approval-field-choices">
      <legend>Questions this reviewer can see</legend>
      {missingSharedFields.length ? <button className="quiet-button focus-ring" type="button" onClick={() =>
        onChange({ ...step, reviewer: { ...reviewer, allowedFields: reviewer.allowedFields.filter(id => !missingSharedFields.includes(id)) } })}>
        Remove unavailable questions
      </button> : null}
      {fields.map(field => {
        const checked = reviewer.allowedFields.includes(field.id)
        return <label key={field.id}><input type="checkbox" checked={checked} disabled={!checked && reviewer.allowedFields.length >= 25} onChange={event =>
          onChange({ ...step, reviewer: { ...reviewer, allowedFields: event.target.checked ? [...reviewer.allowedFields, field.id] : reviewer.allowedFields.filter(id => id !== field.id) } })} /> {field.prompt}</label>
      })}
    </fieldset> : null}
    <div className="approval-fields">
      <label className="inspector-field">Route to this reviewer
        <select className="text-input" value={condition?.fieldId ?? ''} onChange={event => changeCondition(event.target.value)}>
          <option value="">For every submission</option>
          {missingCondition ? <option value={condition.fieldId} disabled>Unavailable question</option> : null}
          {fields.filter(field => conditionType(field.id)).map(field => <option value={field.id} key={field.id}>{field.prompt}</option>)}
        </select>
      </label>
      {condition && !missingCondition ? <>
        <label className="inspector-field">Comparison
          <select className="text-input" value={condition.comparison} onChange={event => onChange({ ...step, condition: { ...condition, comparison: event.target.value as Condition['comparison'] } })}>
            {Object.entries(comparisons).filter(([value]) => numeric || value === 'equals').map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <label className="inspector-field">{currency ? 'Answer (USD)' : 'Answer'}
          {boolean ? <select className="text-input" value={String(condition.value)} onChange={event => onChange({ ...step, condition: { ...condition, value: event.target.value === 'true' } })}>
            <option value="true">Yes</option><option value="false">No</option>
          </select> : <input className="text-input" required type={numeric ? 'number' : 'text'} step={currency ? '0.01' : 'any'} maxLength={500}
            value={Number.isNaN(condition.value) ? '' : String(condition.value)} onChange={event => onChange({ ...step, condition: { ...condition, value: numeric ? event.target.valueAsNumber : event.target.value } })} />}
        </label>
      </> : null}
    </div>
    <button className="quiet-button focus-ring" type="button" onClick={onRemove}>Remove reviewer {index + 1}</button>
  </fieldset>
}
