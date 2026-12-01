import { useId, useState } from 'react'
import { answerIssue } from '../../../shared/answers'
import { visiblePath } from '../../../shared/flowPath'
import { AnswerFieldset } from '../../../shared/ui/AnswerFieldset'
import { QuestionInput } from '../../../shared/ui/QuestionInput'
import { useRespondentFocus } from '../../../shared/ui/useRespondentFocus'
import { templatePreview, type FlowTemplateId } from '../../flows'

export function TemplatePreview({ template }: { readonly template: FlowTemplateId }) {
  const [flow] = useState(() => templatePreview(template))
  const [answers, setAnswers] = useState<Record<string, unknown>>({})
  const [position, setPosition] = useState<number>()
  const [error, setError] = useState<string>()
  const titleId = useId()
  const path = visiblePath(flow, answers)
  const index = position ?? 0
  const step = path[index]
  const choices = flow.choices.filter(choice => choice.stepId === step?.id)
  const isQuestion = step?.kind === 'question'

  // Keep focus on the gallery selection until the operator navigates the preview.
  useRespondentFocus(step?.id, position !== undefined, titleId)

  function changeAnswer(value: unknown) {
    const next = { ...answers, [step.id]: value }
    const reachable = new Set(visiblePath(flow, next).map(entry => entry.id))
    setAnswers(Object.fromEntries(Object.entries(next).filter(([id]) => reachable.has(id))))
    setError(undefined)
  }

  return <form className="note-sheet template-preview" aria-label="Template preview" noValidate onSubmit={event => {
    event.preventDefault()
    if (step?.kind === 'completion') {
      setAnswers({})
      setPosition(0)
      return
    }
    if (!isQuestion) return
    const issue = answerIssue(step, choices.map(choice => choice.id), answers[step.id])
    setError(issue)
    if (!issue) setPosition(index + 1)
  }}>
    <header className="template-preview__header">
      <p className="eyebrow">Template preview</p>
      <p className="muted">Answers stay in this preview.</p>
    </header>
    {step ? <>
      {isQuestion ? <p className="muted">Question {index + 1} of {path.filter(entry => entry.kind === 'question').length}</p> : null}
      <h2 className="display template-preview__prompt" id={titleId} tabIndex={-1}>{step.prompt}</h2>
      {isQuestion ? <>
        {step.required ? <p className="muted">Required</p> : null}
        <AnswerFieldset id={step.id} labelledBy={titleId} disabled={false} error={error}>
          <QuestionInput key={step.id} step={step} choices={choices} value={answers[step.id]} onChange={changeAnswer} />
        </AnswerFieldset>
      </> : null}
      <div className="builder-actions">
        {index > 0 ? <button className="secondary-button focus-ring" type="button" onClick={() => { setError(undefined); setPosition(index - 1) }}>Back</button> : null}
        <button className="primary-button focus-ring" type="submit">
          {step.kind === 'completion' ? 'Restart preview' : path[index + 1]?.kind === 'completion' ? 'Finish preview' : 'Continue'}
        </button>
      </div>
    </> : <p className="status-note" role="alert">This template has no preview path from this screen.</p>}
  </form>
}
