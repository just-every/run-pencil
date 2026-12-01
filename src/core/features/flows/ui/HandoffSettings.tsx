import { useEffect, useState } from 'react'
import { handoffSections, type FormHandoff } from '../../../shared/formHandoff'
import type { AuthoringDraft } from '../authoring'

export function HandoffSettings({ draft, disabled, onDirtyChange, onSave }: {
  draft: AuthoringDraft
  disabled: boolean
  onDirtyChange: (dirty: boolean) => void
  onSave: (handoff: FormHandoff | undefined) => Promise<void>
}) {
  const saved = draft.formSettings?.handoff
  const [value, setValue] = useState(saved)
  const [error, setError] = useState('')
  const questions = draft.steps.filter(step => step.kind === 'question')
  const starts = questions.slice(1)
  const { first } = handoffSections(questions, value?.secondStepId ?? '')
  const dirty = JSON.stringify(saved) !== JSON.stringify(value)
  useEffect(() => {
    onDirtyChange(dirty)
    return () => onDirtyChange(false)
  }, [dirty, onDirtyChange])

  return <details className="quiet-panel">
    <summary className="focus-ring">Two-person form</summary>
    <fieldset className="plain-fieldset" disabled={disabled}>
      <legend>Second section</legend>
      <p className="muted">The first respondent gets a private link to send to the person answering the second section.</p>
      <label className="inspector-field">Start the second section at
        <select className="text-input" value={value?.secondStepId ?? ''} onChange={event => {
          const secondStepId = event.target.value
          const earlier = handoffSections(questions, secondStepId).first
          setValue(secondStepId ? { secondStepId, sharedStepIds: earlier.filter(step => value?.sharedStepIds.includes(step.id)).map(step => step.id) } : undefined)
          setError('')
        }}>
          <option value="">One respondent answers the whole form</option>
          {value && !starts.some(step => step.id === value.secondStepId) ? <option value={value.secondStepId}>Choose a new start question</option> : null}
          {starts.map(step => <option key={step.id} value={step.id}>{step.prompt}</option>)}
        </select>
      </label>
      {value && first.length ? <fieldset className="plain-fieldset">
        <legend>Earlier answers visible to the second respondent</legend>
        {first.map(step => <label key={step.id} className="builder-toggle">
          <input type="checkbox" checked={value.sharedStepIds.includes(step.id)} onChange={event => {
            const shared = new Set(value.sharedStepIds)
            if (event.target.checked) shared.add(step.id)
            else shared.delete(step.id)
            setValue({ ...value, sharedStepIds: first.filter(question => shared.has(question.id)).map(question => question.id) })
          }} />
          <span>{step.prompt}</span>
        </label>)}
      </fieldset> : null}
      {error ? <p role="alert">{error}</p> : null}
      <button type="button" className="secondary-button focus-ring" disabled={!dirty} onClick={() => {
        setError('')
        void onSave(value).catch(reason => setError(reason instanceof Error ? reason.message : 'The handoff settings could not be saved.'))
      }}>Save two-person settings</button>
    </fieldset>
  </details>
}
