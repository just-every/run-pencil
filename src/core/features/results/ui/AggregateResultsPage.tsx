import { Link } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { LoadProblem } from '../../../app/ui/LoadProblem'
import type { OperatorReport, SavedView, SharedReport } from '../../reporting'
import { ReportFigures } from './ReportFigures'
import { reportRequest } from './savedReportApi'

type ViewOption = Pick<SavedView, 'id' | 'name'>

export function AggregateResultsPage({ flowId }: { flowId: string }) {
  const [overview, setOverview] = useState<OperatorReport>()
  const [views, setViews] = useState<ViewOption[]>([])
  const [selection, setSelection] = useState('')
  const [report, setReport] = useState<SharedReport>()
  const [error, setError] = useState<string>()
  const [retry, setRetry] = useState(0)
  const path = `/api/app/flows/${encodeURIComponent(flowId)}`
  useEffect(() => {
    let active = true
    setError(undefined)
    void Promise.all([
      reportRequest<OperatorReport>(`${path}/results`),
      reportRequest<ViewOption[]>(`${path}/saved-views`),
    ]).then(([next, saved]) => {
      if (active) { setOverview(next); setViews(saved) }
    }).catch(reason => { if (active) setError(reason.message) })
    return () => { active = false }
  }, [path, retry])

  useEffect(() => {
    if (!selection) return
    let active = true
    const [kind, id] = selection.split('/')
    const encoded = encodeURIComponent(id)
    const url = kind === 'saved' ? `/api/app/saved-views/${encoded}` : `${path}/results?revisionId=${encoded}`
    setReport(undefined)
    setError(undefined)
    void reportRequest<{ report: SharedReport }>(url).then(next => {
      if (active) setReport(next.report)
    }).catch(reason => { if (active) setError(reason.message) })
    return () => { active = false }
  }, [path, selection, retry])

  const figures = selection ? report : overview?.report
  return <section className="results" aria-labelledby="aggregate-results-title">
    <header className="results-heading">
      <Link className="quiet-button focus-ring" to="/app">All reports</Link>
      <h1 id="aggregate-results-title" className="display">Aggregate results</h1>
      {overview ? <label className="inspector-field">Report
        <select className="text-input" value={selection} onChange={event => { setSelection(event.target.value); setError(undefined) }}>
          <option value="">Current published revision</option>
          {overview.revisions.filter(revision => revision.id !== overview.revisionId).map(revision =>
            <option key={revision.id} value={`revision/${revision.id}`}>Revision {revision.number}</option>)}
          {views.map(view => <option key={view.id} value={`saved/${view.id}`}>{view.name}</option>)}
        </select>
      </label> : null}
    </header>
    {error ? <LoadProblem heading="h2" message={error} retryLabel="Retry report" onRetry={() => setRetry(value => value + 1)} /> : null}
    {figures && !error ? <ReportFigures report={figures} /> : !error ? <p role="status">Loading report…</p> : null}
  </section>
}
