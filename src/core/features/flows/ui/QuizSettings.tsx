import { useEffect, useState, type FormEvent } from 'react'
import type { BuilderDraft } from '../../../app/api'
import { quizChoiceTypes, quizLimits, quizOperands, quizOutcomeChoices, type QuizSettings } from '../../../shared/quiz'
import { quizSettingsIssue } from '../../../shared/quizValidation'
import { ConditionEditor } from './ConditionEditor'

type Props = {
  draft: BuilderDraft
  disabled: boolean
  onDirtyChange: (dirty: boolean) => void
  onSave: (quiz: QuizSettings | undefined) => Promise<void>
}

export function QuizSettingsPanel({ draft, disabled, onDirtyChange, onSave }: Props) {
  const saved = draft.formSettings?.quiz
  const [quiz, setQuiz] = useState(saved)
  const [stepId, setStepId] = useState('')
  const [error, setError] = useState<string>()
  const dirty = JSON.stringify(quiz) !== JSON.stringify(saved)
  useEffect(() => { onDirtyChange(dirty) }, [dirty, onDirtyChange])
  const questions = draft.steps.filter(step => step.kind === 'question' && quizChoiceTypes.includes(step.questionType ?? ''))
  const available = questions.filter(step => draft.choices.some(choice => choice.stepId === step.id) && !quiz?.questions.some(question => question.stepId === step.id))
  const completions = draft.steps.filter(step => step.kind === 'completion')

  function addQuestion() {
    if (!quiz || !available.some(step => step.id === stepId)) return
    const choices = draft.choices.filter(choice => choice.stepId === stepId).map(choice => ({ choiceId: choice.id, points: 0 }))
    if (quiz.mode === 'graded') {
      setQuiz({ ...quiz, questions: [...quiz.questions, { stepId, choices: choices.map(choice => ({ ...choice, correct: false })), correctFeedback: '', incorrectFeedback: '' }] })
    } else {
      setQuiz({ ...quiz, questions: [...quiz.questions, { stepId, choices: choices.map(choice => ({ ...choice, outcomeId: null })), feedback: '' }] })
    }
    setStepId('')
  }

  async function save(event: FormEvent) {
    event.preventDefault()
    const issue = quizSettingsIssue(quiz)
    if (issue) { setError(issue); return }
    setError(undefined)
    try { await onSave(quiz) }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Quiz settings could not be saved.') }
  }

  return <details className="quiet-panel">
    <summary className="focus-ring">Quiz scoring</summary>
    <form onSubmit={save}>
      <fieldset className="plain-fieldset" disabled={disabled}>
        <legend className="sr-only">Quiz scoring</legend>
        <label className="inspector-field">Quiz type<select aria-label="Quiz type" className="text-input" value={quiz?.mode ?? ''} onChange={event => {
          setStepId('')
          setError(undefined)
          const mode = event.target.value
          if (mode === 'graded') setQuiz({ mode, passPoints: 1, questions: [], rules: [] })
          else if (mode === 'personality') setQuiz({ mode, outcomes: [{ id: crypto.randomUUID(), label: '' }, { id: crypto.randomUUID(), label: '' }], questions: [], rules: [] })
          else setQuiz(undefined)
        }}><option value="">No quiz</option><option value="graded">Graded quiz</option><option value="personality">Personality quiz</option></select></label>
        {quiz?.mode === 'graded' ? <label className="inspector-field">Pass mark in points<input className="text-input" type="number" min={1} step={1} required value={quiz.passPoints || ''} onChange={event => setQuiz({ ...quiz, passPoints: event.target.valueAsNumber || 0 })} /></label> : null}
        {quiz?.mode === 'personality' ? <fieldset className="quiet-panel">
          <legend>Personality outcomes</legend>
          <p className="muted">The first listed outcome wins tied positive scores.</p>
          {quiz.outcomes.map((outcome, index) => <div className="builder-actions" key={outcome.id}>
            <label className="inspector-field">Outcome {index + 1} name<input className="text-input" required maxLength={120} value={outcome.label} onChange={event => setQuiz({ ...quiz, outcomes: quiz.outcomes.map(item => item.id === outcome.id ? { ...item, label: event.target.value } : item) })} /></label>
            <button className="quiet-button" type="button" disabled={quiz.outcomes.length <= 2} onClick={() => setQuiz({ ...quiz, outcomes: quiz.outcomes.filter(item => item.id !== outcome.id),
              questions: quiz.questions.map(question => ({ ...question, choices: question.choices.map(choice => choice.outcomeId === outcome.id ? { ...choice, outcomeId: null, points: 0 } : choice) })) })}>Remove outcome {index + 1}</button>
          </div>)}
          <button className="secondary-button" type="button" disabled={quiz.outcomes.length >= quizLimits.outcomes} onClick={() => setQuiz({ ...quiz, outcomes: [...quiz.outcomes, { id: crypto.randomUUID(), label: '' }] })}>Add outcome</button>
        </fieldset> : null}
        {quiz ? <>
          <p className="muted">Score choice questions and give feedback on the completion screen. Skipped questions earn no points.</p>
          {quiz.questions.map((question, index) => {
            const step = questions.find(item => item.id === question.stepId)
            const choices = draft.choices.filter(choice => choice.stepId === question.stepId)
            return <fieldset className="quiet-panel" key={question.stepId}>
              <legend>{step?.prompt ?? 'Unavailable question'}</legend>
              {quiz.mode === 'graded' ? <GradedChoices question={quiz.questions[index]} step={step} choices={choices} onChange={question => setQuiz({ ...quiz, questions: quiz.questions.map((item, i) => i === index ? question : item) })} />
                : <PersonalityChoices question={quiz.questions[index]} choices={choices} outcomes={quiz.outcomes} onChange={question => setQuiz({ ...quiz, questions: quiz.questions.map((item, i) => i === index ? question : item) })} />}
              <button className="quiet-button" type="button" onClick={() => {
                if (quiz.mode === 'graded') setQuiz({ ...quiz, questions: quiz.questions.filter(item => item.stepId !== question.stepId) })
                else setQuiz({ ...quiz, questions: quiz.questions.filter(item => item.stepId !== question.stepId) })
              }}>Remove scoring for this question</button>
            </fieldset>
          })}
          <label className="inspector-field">Question to score<select aria-label="Question to score" className="text-input" value={stepId} onChange={event => setStepId(event.target.value)}>
            <option value="">Choose a choice question</option>
            {available.map(step => <option key={step.id} value={step.id}>{step.prompt}</option>)}
          </select></label>
          <button className="secondary-button" type="button" disabled={!stepId} onClick={addQuestion}>Add scoring</button>
          <fieldset className="quiet-panel">
            <legend>Outcome rules</legend>
            <p className="muted">The first matching rule chooses the completion screen. If none matches, the form uses its usual ending.</p>
            {quiz.rules.map((rule, index) => <fieldset className="quiet-panel" key={index}>
              <legend>Outcome rule {index + 1}</legend>
              <ConditionEditor condition={rule.condition} draft={{ ...draft, choices: [...draft.choices, ...quizOutcomeChoices(quiz)] }}
                operands={[...quizOperands(quiz), ...draft.steps.filter(step => step.kind === 'question')]} onChange={condition => setQuiz({ ...quiz, rules: quiz.rules.map((item, i) => i === index ? { ...item, condition } : item) })} />
              <label className="inspector-field">Completion screen<select aria-label="Completion screen" className="text-input" required value={rule.completionStepId} onChange={event => setQuiz({ ...quiz, rules: quiz.rules.map((item, i) => i === index ? { ...item, completionStepId: event.target.value } : item) })}>
                <option value="">Choose a completion screen</option>{completions.map(step => <option key={step.id} value={step.id}>{step.prompt}</option>)}
              </select></label>
              <button className="quiet-button" type="button" disabled={index === 0} onClick={() => {
                const rules = [...quiz.rules]
                rules.splice(index - 1, 2, rule, rules[index - 1])
                setQuiz({ ...quiz, rules })
              }}>Move rule earlier</button>
              <button className="quiet-button" type="button" onClick={() => setQuiz({ ...quiz, rules: quiz.rules.filter((_, i) => i !== index) })}>Remove rule</button>
            </fieldset>)}
            <button className="secondary-button" type="button" disabled={!completions.length || quiz.rules.length >= quizLimits.rules} onClick={() => setQuiz({ ...quiz, rules: [...quiz.rules, {
              completionStepId: '', condition: { kind: 'group', join: 'and', conditions: [{ kind: 'test', stepId: 'quiz:score', operator: 'greater_than_or_equal', value: quiz.mode === 'graded' ? quiz.passPoints : 1 }] },
            }] })}>Add outcome rule</button>
          </fieldset>
        </> : null}
        {error ? <p role="alert" className="status-note" data-tone="error">{error}</p> : null}
        <button className="primary-button focus-ring" type="submit" disabled={!dirty}>Save quiz settings</button>
      </fieldset>
    </form>
  </details>
}

type Graded = Extract<QuizSettings, { mode: 'graded' }>['questions'][number]
type Personality = Extract<QuizSettings, { mode: 'personality' }>['questions'][number]
type Choices = BuilderDraft['choices']
type Step = BuilderDraft['steps'][number]

function GradedChoices({ question, step, choices, onChange }: { question: Graded; step?: Step; choices: Choices; onChange: (question: Graded) => void }) {
  const entries = choices.map(choice => question.choices.find(item => item.choiceId === choice.id) ?? { choiceId: choice.id, correct: false, points: 0 })
  return <>
    {choices.map((choice, index) => <fieldset className="quiet-panel" key={choice.id}>
      <legend>{choice.label}</legend>
      <label><input type={step?.questionType === 'multiple_choice' ? 'checkbox' : 'radio'} name={question.stepId} checked={entries[index].correct} onChange={event => {
        const correct = event.target.checked
        onChange({ ...question, choices: entries.map((item, i) => i === index ? { ...item, correct } : step?.questionType !== 'multiple_choice' ? { ...item, correct: false } : item) })
      }} /> Correct answer</label>
      <Points value={entries[index].points} onChange={points => onChange({ ...question, choices: entries.map((item, i) => i === index ? { ...item, points } : item) })} />
    </fieldset>)}
    <Feedback label="Feedback for correct answers" value={question.correctFeedback} onChange={correctFeedback => onChange({ ...question, correctFeedback })} />
    <Feedback label="Feedback for incorrect answers" value={question.incorrectFeedback} onChange={incorrectFeedback => onChange({ ...question, incorrectFeedback })} />
  </>
}

function PersonalityChoices({ question, choices, outcomes, onChange }: { question: Personality; choices: Choices; outcomes: Array<{ id: string; label: string }>; onChange: (question: Personality) => void }) {
  const entries = choices.map(choice => question.choices.find(item => item.choiceId === choice.id) ?? { choiceId: choice.id, outcomeId: null, points: 0 })
  return <>
    {choices.map((choice, index) => <fieldset className="quiet-panel" key={choice.id}>
      <legend>{choice.label}</legend>
      <label className="inspector-field">Points go to<select aria-label="Points go to" className="text-input" value={entries[index].outcomeId ?? ''} onChange={event => {
        const outcomeId = event.target.value || null
        onChange({ ...question, choices: entries.map((item, i) => i === index ? { ...item, outcomeId, points: outcomeId ? item.points || 1 : 0 } : item) })
      }}><option value="">No outcome</option>{outcomes.map((outcome, i) => <option key={outcome.id} value={outcome.id}>{outcome.label || `Outcome ${i + 1}`}</option>)}</select></label>
      <Points value={entries[index].points} disabled={!entries[index].outcomeId} onChange={points => onChange({ ...question, choices: entries.map((item, i) => i === index ? { ...item, points } : item) })} />
    </fieldset>)}
    <Feedback label="Question feedback" value={question.feedback} onChange={feedback => onChange({ ...question, feedback })} />
  </>
}

function Points({ value, disabled, onChange }: { value: number; disabled?: boolean; onChange: (points: number) => void }) {
  return <label className="inspector-field">Points<input className="text-input" type="number" min={0} max={quizLimits.points} step={1} disabled={disabled} value={value} onChange={event => onChange(event.target.valueAsNumber || 0)} /></label>
}

function Feedback({ label, value, onChange }: { label: string; value: string; onChange: (text: string) => void }) {
  return <label className="inspector-field">{label}<textarea className="text-input" maxLength={quizLimits.feedback} value={value} onChange={event => onChange(event.target.value)} /></label>
}
