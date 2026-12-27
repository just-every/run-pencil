import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { newAnswerIssue } from '../../../shared/answers'
import { visiblePath } from '../../../shared/flowPath'
import { scoreOptions } from '../../../shared/scoreQuestions'
import { AnswerFieldset } from '../../../shared/ui/AnswerFieldset'
import { QuestionInput } from '../../../shared/ui/QuestionInput'
import { templatePreview, templatePreviewFlow, type FlowTemplateId } from '../../flows'

type PreviewFlow = ReturnType<typeof templatePreviewFlow>

function firstAnswers(flow: PreviewFlow) {
  const first = flow.steps[0]
  const choices = flow.choices.filter(choice => choice.stepId === first.id)
  return choices.length
    ? choices.map(choice => ({ value: choice.id, label: choice.label }))
    : scoreOptions(first.questionType ?? '')
}

/** Group the actual first answers by where they lead, including the default path. */
function followUps(template: FlowTemplateId) {
  const flow = templatePreviewFlow(template)
  const groups = new Map<string, string[]>()
  for (const { value, label } of firstAnswers(flow)) {
    const [, next] = visiblePath(flow, { [flow.steps[0].id]: value })
    groups.set(next.prompt, [...(groups.get(next.prompt) ?? []), typeof value === 'number' ? String(value) : label])
  }
  return Array.from(groups, ([prompt, answers]) => `${answers.join(', ')} → ${prompt}`)
}

export function TemplatePreview({ template, onPreview, disabled }: { template: FlowTemplateId; onPreview: () => void; disabled: boolean }) {
  const { prompt, questionType, labels, branching } = templatePreview(template)
  const paths = useMemo(() => branching ? followUps(template) : [], [branching, template])
  return <figure className="note-sheet template-preview" aria-label="First question preview">
    <p className="display template-preview__prompt">{prompt}</p>
    {branching ? <>
      <ul className="template-preview__paths">{paths.map(path => <li key={path}>{path}</li>)}</ul>
      <button className="secondary-button focus-ring" type="button" aria-haspopup="dialog" disabled={disabled} onClick={onPreview}>Try a path</button>
    </> : labels.length ? <div className="template-preview__answers">{labels.map((label, index) => <span className="answer-chip" data-wash={index < 3 ? index : undefined} key={label}>{label}</span>)}</div>
      : questionType === 'nps' ? <div className="template-preview__scale">{Array.from({ length: 11 }, (_, score) => <span key={score}>{score}</span>)}</div>
        : <span className="template-preview__line" />}
  </figure>
}

/** Mounted outside the draft form. Closing the dialog discards the entire trial. */
export function TemplatePreviewDialog({ template, onClose }: { template: { id: FlowTemplateId; title: string }; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const titleId = useId()
  const promptId = useId()
  const progressId = useId()
  const endingId = useId()
  const [flow] = useState(() => templatePreviewFlow(template.id))
  const [answers, setAnswers] = useState<Record<string, unknown>>({})
  const [index, setIndex] = useState(0)
  const [error, setError] = useState<string>()
  const path = visiblePath(flow, answers)
  const step = path[index]
  const choices = flow.choices.filter(choice => choice.stepId === step.id)
  const complete = step.kind === 'completion'
  const firstAnswer = firstAnswers(flow).find(option => option.value === answers[path[0].id])

  useEffect(() => { dialog.current?.showModal() }, [])
  useEffect(() => { heading.current?.focus() }, [step.id])

  function changeAnswer(value: unknown) {
    setError(undefined)
    const next = { ...answers, [step.id]: value }
    const reachable = new Set(visiblePath(flow, next).map(entry => entry.id))
    setAnswers(Object.fromEntries(Object.entries(next).filter(([id]) => reachable.has(id))))
  }

  function goTo(position: number) {
    setError(undefined)
    setIndex(position)
  }

  function advance() {
    const issue = newAnswerIssue(step, choices.map(choice => choice.id), answers[step.id])
    if (issue) setError(issue)
    else goTo(index + 1)
  }

  return <dialog className="panel template-dialog" ref={dialog} aria-labelledby={titleId} onClose={onClose}>
    <header>
      <p className="eyebrow">Template preview</p>
      <button className="quiet-button focus-ring" type="button" onClick={() => dialog.current?.close()}>Close preview</button>
    </header>
    <h2 className="display" id={titleId}>{template.title}</h2>
    <p className="muted">Try the questions without creating a draft. Preview answers are never saved.</p>
    <div className="note-sheet template-dialog__screen">
      <p id={progressId} className="eyebrow">{complete ? 'Preview complete' : `Question ${index + 1} of ${path.length - 1} · ${step.required ? 'Required' : 'Optional'}`}</p>
      {index > 0 && firstAnswer ? <p className="muted">You chose {typeof firstAnswer.value === 'number' ? `${firstAnswer.value} (${firstAnswer.label})` : firstAnswer.label}</p> : null}
      <h3 ref={heading} id={promptId} aria-describedby={complete ? `${progressId} ${endingId}` : progressId} tabIndex={-1} data-quiet-focus>{step.prompt}</h3>
      {complete ? <p id={endingId}>No response was recorded.</p> :
        <AnswerFieldset key={step.id} id={step.id} labelledBy={promptId} error={error} disabled={false}>
          <QuestionInput step={step} choices={choices} value={answers[step.id]} onChange={changeAnswer} />
        </AnswerFieldset>}
    </div>
    <footer className="builder-actions">
      {index > 0 ? <button className="quiet-button focus-ring" type="button" onClick={() => goTo(index - 1)}>Back</button> : null}
      {complete ? <button className="primary-button focus-ring" type="button" onClick={() => { setAnswers({}); goTo(0) }}>Start over</button>
        : <button className="primary-button focus-ring" type="button" onClick={advance}>{path[index + 1].kind === 'completion' ? 'Preview ending' : 'Continue'}</button>}
    </footer>
  </dialog>
}
