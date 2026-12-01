import { useEffect, useState } from 'react'
import { reportingApi, type LedgerFilter } from '../../../app/api'
import type { QuizReport } from '../../reporting'
import { keepIfSame, useQuietRefresh } from '../../../shared/ui/useQuietRefresh'

const percent = (fraction: number) => `${(100 * fraction).toFixed(1)}%`

export function QuizReportPanel({ flowId, revisionId, filter, refresh }: { flowId: string; revisionId: string; filter: LedgerFilter; refresh: number }) {
  const [report, setReport] = useState<QuizReport>()
  const [error, setError] = useState<string>()
  const selection = JSON.stringify({ ...filter, revisionId, offset: undefined })
  const load = () => reportingApi.quiz(flowId, JSON.parse(selection))
  useEffect(() => {
    let active = true
    setReport(undefined)
    setError(undefined)
    void load().then(data => { if (active) setReport(data) }).catch(reason => {
      if (active) setError(reason instanceof Error ? reason.message : 'Quiz results could not load.')
    })
    return () => { active = false }
  }, [flowId, selection, refresh])
  useQuietRefresh(async () => {
    if (!report) return
    const next = await load()
    setReport(current => keepIfSame(current, next, ['cutoff']))
  })

  return <section className="panel results-card" aria-labelledby="quiz-report-title">
    <h2 className="display" id="quiz-report-title">Quiz results</h2>
    {error ? <p role="alert">{error}</p> : !report ? <p role="status">Loading quiz results…</p> : <>
      <p>{report.scored} scored responses</p>
      {report.mode === 'graded' ? <p>Pass rate {report.passRate === null ? '—' : percent(report.passRate)} ({report.passed} of {report.scored}, pass mark {report.passPoints} points)</p> : null}
      <h3>Score distribution</h3>
      {report.distribution.length ? <ul>{report.distribution.map(row => <li key={row.score}>{row.score} points · {row.count} responses</li>)}
        {report.otherScores ? <li>Other scores · {report.otherScores} responses</li> : null}</ul> : <p>No scores in this selection.</p>}
      {report.mode === 'graded' ? <><h3>Question correctness</h3><ul>{report.correctness.map(question => <li key={question.stepId}>
        {question.prompt} · {question.correct} of {question.answered} correct{question.answered > 0 ? ` (${percent(question.correct / question.answered)})` : ''}
      </li>)}</ul></> : null}
      {report.mode === 'personality' ? <><h3>Personality outcomes</h3><ul>{report.outcomes.map(outcome => <li key={outcome.id}>{outcome.label} · {outcome.count} responses</li>)}
        {report.noOutcome ? <li>No outcome · {report.noOutcome} responses</li> : null}</ul></> : null}
    </>}
  </section>
}
