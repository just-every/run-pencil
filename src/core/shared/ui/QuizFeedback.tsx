import type { FlowStep } from '../../app/api'
import type { QuizReceipt } from '../quiz'

export function QuizFeedback({ result, steps }: { result: QuizReceipt; steps: FlowStep[] }) {
  return <section aria-label="Quiz result">
    {result.outcome ? <p>Your outcome <strong>{result.outcome.label}</strong></p> : null}
    <p>Score <strong>{result.score} {result.score === 1 ? 'point' : 'points'}</strong>{result.passed !== undefined ? result.passed ? ' · Passed' : ' · Below pass mark' : ''}</p>
    {result.feedback.length ? <ul>
      {result.feedback.map(({ stepId, text, correct }) => <li key={stepId}>
        <strong>{steps.find(step => step.id === stepId)?.prompt}</strong>
        {correct === undefined ? null : correct ? ' · Correct' : ' · Incorrect'}
        {text ? <p>{text}</p> : null}
      </li>)}
    </ul> : null}
  </section>
}
