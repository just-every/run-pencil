import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ApiError, api, type PublicFlow } from '../../../app/api'
import { isUnanswered } from '../../../shared/answers'
import { interpolateAnswerRecall } from '../../../shared/answerRecall'
import { visiblePath } from '../../../shared/flowPath'
import { AnswerFieldset } from '../../../shared/ui/AnswerFieldset'
import { QuestionInput } from '../../../shared/ui/QuestionInput'

export function TestResponseForm({ flowId, revisionId, onSaved }: { flowId: string; revisionId: string; onSaved: () => void }) {
  const [flow, setFlow] = useState<PublicFlow>()
  const [answers, setAnswers] = useState<Record<string, unknown>>({})
  const [error, setError] = useState<string>()
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)
  const pending = useRef(false)

  useEffect(() => {
    let active = true
    void api.testResponseForm(flowId, revisionId).then(value => {
      if (active) setFlow(value)
    }).catch(reason => {
      if (active) setError(reason instanceof Error ? reason.message : 'The published form could not load.')
    })
    return () => { active = false }
  }, [flowId, revisionId])

  const path = flow ? visiblePath(flow, answers) : []
  const questions = path.filter(step => step.kind === 'question')
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (pending.current || !flow) return
    pending.current = true
    setSaving(true)
    setError(undefined)
    setFieldErrors({})
    try {
      await api.recordTestResponse(flowId, revisionId, questions.flatMap(({ id }) =>
        isUnanswered(answers[id]) ? [] : [{ stepId: id, value: answers[id] }],
      ))
      onSaved()
    } catch (reason) {
      if (reason instanceof ApiError && reason.details?.length) {
        setFieldErrors(Object.fromEntries(reason.details.map(detail => [detail.stepId, detail.reason])))
      } else {
        setError(reason instanceof Error ? reason.message : 'The test response could not be recorded.')
      }
    } finally {
      pending.current = false
      setSaving(false)
    }
  }

  return <form id="test-response-form" className="panel results-test-response" aria-labelledby="test-response-title" onSubmit={event => void submit(event)} noValidate>
    <h2 id="test-response-title" className="display">Test response{flow ? ` · revision ${flow.revision.number}` : ''}</h2>
    <p className="muted">Use synthetic answers. Pencil labels the response in Results and skips all deliveries and payments.</p>
    {!flow && !error ? <p role="status">Loading published questions…</p> : null}
    {flow ? questions.map(step => {
      const recall = (value: string) => interpolateAnswerRecall(value, flow, answers, step.id)
      const titleId = `test-question-${step.id}`
      return <AnswerFieldset key={step.id} id={titleId} labelledBy={titleId} disabled={saving} error={fieldErrors[step.id]}>
        <p id={titleId}><strong>{recall(step.prompt)}</strong>{step.required ? ' · Required' : ''}</p>
        {step.helperText ? <p className="muted">{recall(step.helperText)}</p> : null}
        <QuestionInput step={{ ...step, prompt: recall(step.prompt) }} choices={flow.choices.filter(choice => choice.stepId === step.id).map(choice => ({ ...choice, label: recall(choice.label) }))} value={answers[step.id]} onChange={value => {
          const next = { ...answers, [step.id]: value }
          const reachable = new Set(visiblePath(flow, next).map(question => question.id))
          setAnswers(Object.fromEntries(Object.entries(next).filter(([id]) => reachable.has(id))))
          setFieldErrors({})
          setError(undefined)
        }} />
      </AnswerFieldset>
    }) : null}
    {error ? <p role="alert" className="status-note" data-tone="error">{error}</p> : null}
    {flow ? <button className="primary-button focus-ring" type="submit" disabled={saving}>{saving ? 'Saving test response…' : 'Save test response'}</button> : null}
  </form>
}
