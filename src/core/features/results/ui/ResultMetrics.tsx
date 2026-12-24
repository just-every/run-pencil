import type { FlowResults } from '../../../app/api'
function duration(milliseconds:number) {
  if (milliseconds < 60000) return `${Math.round(milliseconds / 1000)}s`
  const minutes = Math.round(milliseconds / 60000)
  return minutes >= 60 ? `${Math.floor(minutes / 60)}h ${minutes % 60}m` : `${minutes}m`
}
const counted = (value: number, noun: string) => `${value} ${noun}${value === 1 ? '' : 's'}`
export function ResultMetrics({results}:{results:FlowResults}) {
  const filtered = results.rateBasis === 'responses'
  // A rate needs every completion counted among its starts or views, and an average needs recorded durations; otherwise the figure has no samples to show.
  const rate = results.rateDenominator > 0 && results.rateNumerator <= results.rateDenominator
  const timed = results.durationSamples > 0 && results.totalCompletionMilliseconds > 0
  return <>
    <p className="eyebrow results-metrics-label">Session metrics</p>
    <div className="results-grid results-summary">
      <article className="panel metric-card"><span className="muted">Responses</span><strong>{results.completedResponses}</strong><span className="muted">{results.liveCompletedResponses} live · {results.importedResponses} imported{results.testResponses ? ` · ${results.testResponses} test` : ''}{results.unpaidResponses ? ` · ${results.unpaidResponses} unpaid or refunded` : ''}</span></article>
      <article className="panel metric-card"><span className="muted">Starts</span><strong>{results.starts}</strong><span className="muted">{filtered ? 'filtered starts' : 'recorded starts in this selection'}</span></article>
      <article className="panel metric-card"><span className="muted">Completion rate</span><strong>{rate ? `${Math.round(results.completionRate * 100)}%` : 'No samples'}</strong><span className="muted">{counted(results.rateNumerator, 'completion')} / {counted(results.rateDenominator, filtered ? 'filtered start' : 'view')} in this selection</span></article>
      <article className="panel metric-card"><span className="muted">Average time</span><strong>{timed ? duration(results.averageCompletionMilliseconds) : 'No samples'}</strong><span className="muted">{results.totalCompletionMilliseconds}ms total / {counted(results.durationSamples, 'completed response')}</span></article>
      <article className="panel metric-card"><span className="muted">On-time follow-up</span><strong>{results.followUp.rate === null ? 'No samples' : `${Math.round(results.followUp.rate * 100)}%`}</strong><span className="muted">{results.followUp.onTime} contacted by the deadline / {counted(results.followUp.qualifying, 'qualifying response')}</span></article>
    </div>
    <p className="muted">“Live” counts native responses excluding marked tests. It includes provider test mode. {results.unpaidResponses ? 'Answers of unpaid and refunded orders are included and counted here. The submission inbox says for each one whether it is paid.' : 'Released answers can include unpaid and refunded orders. Do not infer who paid from these counts.'}</p>
    <p className="muted">{filtered ? `Started-to-completed among filtered responses. View-based rates are unfiltered by response filters; ${results.views} views belong to the selected revision and date range.` : 'Completion uses the completions and views of the same revision and dates.'} Imported responses count as responses and keep their answers, but add no starts, completions in the rate or time samples.</p>
    <details className="results-scope"><summary>How we count</summary><p className="muted">Summary scope: {results.allRevisions ? 'all published revisions' : `revision ${results.revision.number}`}, combined with the response filters below. Every count uses this selection. Response filters can select only retained responses, so started-to-completed includes matching released and quarantined responses; sessions without a response cannot be matched by an answer. With revision or date only, views and starts include sessions without a response. Each question version keeps its own labels and answers.</p></details>
  </>
}
