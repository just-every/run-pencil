import { useEffect, useState, type FormEvent } from 'react'
import { civilParts, nextDay } from '../../../shared/civilTime'
import { shortDateTime, shortPeriod } from '../../../shared/ui/shortDate'
import type { ScorecardOptions, ScorecardReport, ScoreStats } from '../../reporting/scorecardModel'
import type { SavedView } from '../../reporting'
import { reportRequest } from './savedReportApi'
import { TrendChart } from './TrendChart'
import './trends.css'

type Source = ScorecardOptions & { title: string }
const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 })
const questionKey = (question: Source['questions'][number]) => JSON.stringify([question.id, question.revisionId])

export function ProgramScorecards({ dashboardId, views }: { dashboardId: string; views: SavedView[] }) {
  const sources = views.filter((view, index) => views.findIndex(item => item.flowId === view.flowId) === index)
  const [selected, setSelected] = useState('')
  const flowId = sources.some(source => source.flowId === selected) ? selected : sources[0]?.flowId
  return <section className="saved-report" aria-label="Program scorecards">
    <h3>Program scorecards</h3>
    {flowId ? <>
      <label className="inspector-field">Scorecard source view<select className="text-input" value={flowId} onChange={event => setSelected(event.target.value)}>
        {sources.map(view => <option key={view.flowId} value={view.flowId}>{view.name}</option>)}
      </select></label>
      <ScorecardSource key={flowId} path={`/api/app/report-dashboards/${encodeURIComponent(dashboardId)}/scorecards/${encodeURIComponent(flowId)}`} />
    </> : <p>Add a saved view of a form with an NPS, CSAT or CES question to this program dashboard.</p>}
  </section>
}

function ScorecardSource({ path }: { path: string }) {
  const [source, setSource] = useState<Source>()
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    void reportRequest<Source>(path).then(result => { if (active) setSource(result) }).catch(reason => { if (active) setError(reason.message) })
    return () => { active = false }
  }, [path])
  if (error) return <p role="alert">{error}</p>
  if (!source) return <p role="status">Loading score questions…</p>
  return <>
    <p>Live released responses from {source.title}. Saved view filters and evidence dates apply to the saved views below.</p>
    {source.questions.length ? <ScorecardControls path={path} source={source} /> : <p>Publish an NPS, CSAT or CES question on this form to see its scorecard.</p>}
  </>
}

function ScorecardControls({ path, source }: { path: string; source: Source }) {
  const today = civilParts(new Date(), source.zone).day
  const [from, setFrom] = useState(() => new Date(Date.parse(today + 'T12:00:00Z') - 89 * 86_400_000).toISOString().slice(0, 10))
  const [to, setTo] = useState(() => nextDay(today))
  const [selectedQuestion, setSelectedQuestion] = useState(() => questionKey(source.questions[0]))
  const [unit, setUnit] = useState('week')
  const [breakdown, setBreakdown] = useState('')
  const [result, setResult] = useState<{ report: ScorecardReport; prompt: string; dimension: string }>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const load = async (event: FormEvent) => {
    event.preventDefault()
    setBusy(true)
    setError('')
    setResult(undefined)
    try {
      const question = source.questions.find(item => questionKey(item) === selectedQuestion)!
      const query = new URLSearchParams({ stepId: question.id, from, to, unit })
      if (question.revisionId) query.set('revisionId', question.revisionId)
      if (breakdown) query.set('breakdown', breakdown)
      const report = await reportRequest<ScorecardReport>(`${path}/trends?${query}`)
      const dimension = breakdown === 'channel' ? 'Channel' : source.hiddenFields.find(field => `hidden:${field.id}` === breakdown)?.name ?? ''
      const prompt = question.revisionNumber ? `${question.prompt} (revision ${question.revisionNumber})` : question.prompt
      setResult({ report, prompt, dimension })
    } catch (reason) {
      setError((reason as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return <>
    <form className="report-form" onSubmit={load}>
      <label className="inspector-field">Scorecard question<select className="text-input" value={selectedQuestion} onChange={event => setSelectedQuestion(event.target.value)}>
        {source.questions.map(question => <option key={questionKey(question)} value={questionKey(question)}>{question.type.toUpperCase()} · {question.prompt}{question.revisionNumber ? ` (revision ${question.revisionNumber})` : ''}</option>)}
      </select></label>
      <label className="inspector-field">Scorecard from<input className="text-input" type="date" required value={from} onChange={event => setFrom(event.target.value)} /></label>
      <label className="inspector-field">Scorecard until (exclusive)<input className="text-input" type="date" required value={to} onChange={event => setTo(event.target.value)} /></label>
      <label className="inspector-field">Scorecard period<select className="text-input" value={unit} onChange={event => setUnit(event.target.value)}>
        <option value="week">Weekly</option><option value="day">Daily</option><option value="month">Monthly</option><option value="quarter">Quarterly</option>
      </select></label>
      <label className="inspector-field">Break down by<select className="text-input" value={breakdown} onChange={event => setBreakdown(event.target.value)}>
        <option value="">Overall only</option><option value="channel">Channel</option>
        {source.hiddenFields.map(field => <option key={field.id} value={`hidden:${field.id}`}>{field.name}</option>)}
      </select></label>
      <div><button className="secondary-button focus-ring" type="submit" disabled={busy}>{busy ? 'Loading scorecard…' : 'Show scorecard'}</button></div>
    </form>
    {error ? <p role="alert">{error}</p> : null}
    {result ? <ScorecardResults {...result} /> : null}
  </>
}

function ScoreDistribution({ stats }: { stats: ScoreStats }) {
  return <>
    {stats.shares.map(share => <p key={share.label}>{share.label} {number.format(share.percentage)}%</p>)}
    <details><summary>Score distribution</summary><ul>
      {stats.distribution.map(bucket => <li key={bucket.answer}>Score {bucket.answer} · {bucket.count} ({number.format(bucket.share)}%)</li>)}
    </ul></details>
  </>
}

function ScorecardResults({ report, prompt, dimension }: { report: ScorecardReport; prompt: string; dimension: string }) {
  const title = report.type.toUpperCase()
  const unit = report.type === 'nps' ? ' points' : report.type === 'csat' ? ' pp' : ''
  const score = (stats: ScoreStats) => number.format(stats.score) + (report.type === 'csat' ? '%' : '')
  const margin = (stats: ScoreStats) => stats.marginOfError === null ? '—' : `±${number.format(stats.marginOfError)}${unit}`
  const breakdown = report.breakdown
  return <section aria-label={`${title} scorecard results`}>
    <h4>{title} · {prompt}</h4>
    <p className="muted">Periods use {report.zone}. Evidence through {shortDateTime(report.cutoff, report.zone)}. Scores require at least {report.threshold} answers. Margins of error use an approximate 95% confidence level.</p>
    <TrendChart report={{ metric: 'score', periods: report.periods.map(period => ({ ...period, value: period.stats?.score ?? null })) }} />
    <div className="trend-table-scroll focus-ring" role="region" aria-label="Scorecard period values" tabIndex={0}>
      <table className="trend-table">
        <caption>{title} over time</caption>
        <thead><tr><th scope="col">Period</th><th scope="col">Score</th><th scope="col">Answered</th><th scope="col">95% margin of error</th><th scope="col">Distribution</th><th scope="col">Invitation response rate</th><th scope="col">Revisions</th></tr></thead>
        <tbody>{report.periods.map(({ stats, responseRate, ...period }) => <tr key={period.start}>
          <th scope="row">{shortPeriod(period.label)}</th>
          {stats ? <><td>{score(stats)}</td><td>{stats.answered}</td><td>{margin(stats)}</td><td><ScoreDistribution stats={stats} /></td></> : <td colSpan={4}>Below minimum</td>}
          <td>{responseRate ? `${number.format(responseRate.percentage)}% (${responseRate.responded} of ${responseRate.invited})` : '—'}</td>
          <td>{period.revisions.map(revision => <p key={revision.revisionId}>Revision {revision.revisionNumber}</p>)}</td>
        </tr>)}</tbody>
      </table>
    </div>
    <p className="muted">Invitation response rates group confirmed sends by send date and count released replies through the evidence date. A rate needs at least {report.threshold} confirmed sends.</p>
    {breakdown ? <>
      <h4>{title} by {dimension}</h4>
      {breakdown.groups.length ? <div className="trend-table-scroll focus-ring" role="region" aria-label="Scorecard breakdown" tabIndex={0}>
        <table className="trend-table">
          <caption>Breakdown for the selected date range</caption>
          <thead><tr><th scope="col">{dimension}</th><th scope="col">Score</th><th scope="col">Answered</th><th scope="col">95% margin of error</th><th scope="col">Distribution</th></tr></thead>
          <tbody>{breakdown.groups.map(({ key, label, stats }) => <tr key={key ?? ''}>
            <th scope="row">{label}</th><td>{score(stats)}</td><td>{stats.answered}</td><td>{margin(stats)}</td><td><ScoreDistribution stats={stats} /></td>
          </tr>)}</tbody>
        </table>
      </div> : <p>No groups are available for this breakdown.</p>}
      {breakdown.hasSuppressedGroups ? <p>Some groups are withheld under the workspace disclosure threshold.</p> : null}
    </> : null}
  </section>
}
