import { questionHeadings } from './questionHeadings'
import { TestResponseForm } from './TestResponseForm'
import { SavedReports, type ReportCrossSelection } from './SavedReports'
import { ResultMetrics } from './ResultMetrics'
import { DeviceSplit } from './DeviceSplit'
import type { DeviceReport } from '../../reporting'
import { TrafficPanel } from './TrafficPanel'
import { CollectorComparison } from '../../collectors'
import { TrendsPanel } from './TrendsPanel'
import { CrosstabPanel } from './CrosstabPanel'
import { NotificationsPanel } from '../../notifications'
import { ArrowLeft, PencilLine } from 'lucide-react'
import { Link, useParams } from '@tanstack/react-router'
import { useEffect, useMemo, useState } from 'react'
import { QuestionResults } from './QuestionResults'
import { RevisionComparison } from './RevisionComparison'
import { ResponseLedger } from './ResponseLedger'
import { QuarantineReview } from './QuarantineReview'
import { api, reportingApi, type QuestionReport, type FlowResults, type LedgerFilter, type Ledger } from '../../../app/api'
import { LoadProblem, loadFailure, type LoadFailure } from '../../../app/ui/LoadProblem'
import { keepIfSame, useQuietRefresh } from '../../../shared/ui/useQuietRefresh'

export function ResultsPage() {
  const { flowId } = useParams({ from: '/app/flows/$flowId/results' })
  const [crossing, setCrossing] = useState<ReportCrossSelection>()
  const [results, setResults] = useState<FlowResults>()
  const [testing, setTesting] = useState(false)
  const [testSaved, setTestSaved] = useState(false)
  const [comparing, setComparing] = useState(false)
  const [published, setQuestions] = useState<QuestionReport[]>([])
  const questions = useMemo(() => published.map(questionHeadings(published)), [published])
  const [responseFilter, setResponseFilter] = useState<LedgerFilter>({})
  const [devices, setDevices] = useState<DeviceReport>()
  const [selectedRevision, setSelectedRevision] = useState<string>()
  const [revisions, setRevisions] = useState<Ledger['revisions']>([])
  const [timeZone, setTimeZone] = useState<string>()
  const [refresh, setRefresh] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<LoadFailure>()
  const [metadataLoaded, setMetadataLoaded] = useState(false)
  const [exportSlot, setExportSlot] = useState<HTMLDivElement | null>(null)

  // Stop showing the previous questions before the new revision reaches their text filters.
  function selectRevision(revisionId?: string) {
    if (revisionId !== selectedRevision) setBusy(true)
    setSelectedRevision(revisionId)
    setTesting(false)
    setTestSaved(false)
  }

  const currentRevision = revisions.find(revision => revision.isCurrent)
  const privateHistory = results?.flow.status === 'draft'
  const revisionLabel = privateHistory ? 'Imported revision' : 'Published revision'
  const canTest = results && !privateHistory && results.flow.status !== 'archived' && currentRevision?.id === results.revision.id && selectedRevision !== 'all'
  const unpublished = metadataLoaded && revisions.length === 0
  const selectionKey = JSON.stringify({...responseFilter,offset:undefined})
  useEffect(() => {
    let active = true
    void api.workspace().then(workspace=>{if(active)setTimeZone(workspace.timeZone)}).catch(reason=>{if(active)setError(loadFailure(reason,'Results metadata could not load.'))})
    return ()=>{active=false}
  },[flowId,refresh])
  // The revision list comes with the ledger's first page, read once here and shared with the ledger below it (same request).
  // When the results read failed there is no ledger below it: the same read says whether the flow has no published revision yet.
  const ledgerRevision = selectedRevision === 'all' ? undefined : selectedRevision ?? results?.revision.id
  const resultsFailed = error !== undefined
  useEffect(() => {
    if (!results && !resultsFailed) return
    let active = true
    void reportingApi.ledger(flowId,{revisionId:ledgerRevision}).then(ledger=>{if(active){setRevisions(ledger.revisions);setMetadataLoaded(true)}}).catch(reason=>{if(active)setError(loadFailure(reason,'Results metadata could not load.'))})
    return ()=>{active=false}
  },[flowId,refresh,ledgerRevision,results?.revision.id,resultsFailed])
  useEffect(() => {
    let active = true
    setError(undefined); setBusy(true)
    const all = selectedRevision === 'all'
    void api.results(flowId,all?undefined:selectedRevision,responseFilter,all)
      .then(async result=>({result,questions:await reportingApi.questions(flowId,all?undefined:result.revision.id,responseFilter)}))
      .then(report=>{if(active){setResults(report.result);setQuestions(report.questions)}})
      .catch(reason=>{if(active)setError(loadFailure(reason,'Results could not load.'))})
      .finally(()=>{if(active)setBusy(false)})
    return ()=>{active=false}
  },[flowId,refresh,selectedRevision,selectionKey])

  const filter = useMemo(() => ({ ...responseFilter, revisionId: selectedRevision === 'all' ? undefined : selectedRevision ?? results?.revision.id }),[responseFilter,selectedRevision,results?.revision.id])
  const filterKey = JSON.stringify({ ...filter, offset: undefined })
  useEffect(() => {
    if (!results) return
    let active = true; setDevices(undefined)
    void reportingApi.devices(flowId, filter).then(report => { if (active) setDevices(report) }).catch(reason => { if (active) setError(loadFailure(reason, 'Device counts could not load.')) })
    return () => { active = false }
  }, [flowId, filterKey, refresh, results?.revision.id])

  useQuietRefresh(async () => {
    if (!results || busy || comparing) return
    const all = selectedRevision === 'all'
    const result = await api.results(flowId, all ? undefined : selectedRevision, responseFilter, all)
    const [nextQuestions, nextDevices] = await Promise.all([
      reportingApi.questions(flowId, all ? undefined : result.revision.id, responseFilter),
      reportingApi.devices(flowId, { ...responseFilter, revisionId: all ? undefined : selectedRevision ?? result.revision.id }),
    ])
    setResults(current => keepIfSame(current, result, ['cutoff'])); setQuestions(current => keepIfSame(current, nextQuestions)); setDevices(current => keepIfSame(current, nextDevices))
  })

  return (
    <section className="results" aria-labelledby="results-title" aria-busy={busy}>
      <header className="results-heading">
        <div className="results-heading__nav"><Link className="quiet-button focus-ring" to="/app"><ArrowLeft aria-hidden="true" size={16} /> All flows</Link><Link className="secondary-button focus-ring" to="/app/flows/$flowId/builder" params={{ flowId }}><PencilLine aria-hidden="true" size={15} /> Builder</Link></div>
        <h1 id="results-title" className="display">{results?.flow.title ?? 'Results'}</h1>
        {privateHistory && <p>Private history · This draft has not been published.</p>}
        {unpublished || error?.notFound ? null : <div className="results-heading__tools">
          <label className="inspector-field">{revisionLabel}<select aria-label={revisionLabel} className="text-input" value={selectedRevision ?? ''} onChange={(event) => selectRevision(event.target.value || undefined)}><option value="">{privateHistory ? 'Imported history' : 'Current published revision'}</option><option value="all">{privateHistory ? 'All imported revisions' : 'All published revisions'}</option>{revisions.map((revision) => <option key={revision.id} value={revision.id}>Revision {revision.number}{revision.isCurrent ? ' · current' : ''}</option>)}</select></label>
          <Link className="secondary-button focus-ring" to="/app/flows/$flowId/inbox" params={{ flowId }}>Submission inbox</Link>
          {canTest ? <button className="secondary-button focus-ring" type="button" aria-expanded={testing} aria-controls={testing ? 'test-response-form' : undefined} onClick={() => { setTesting(value => !value); setTestSaved(false) }}>Record test response</button> : null}
          <div className="results-heading__exports" ref={setExportSlot} />
        </div>}
        {revisions.length > 1 ? <button className="quiet-button focus-ring results-compare" type="button" aria-expanded={comparing} aria-controls="revision-comparison" onClick={() => setComparing(true)}>Compare revisions</button> : null}
      </header>
      {canTest && testing && !comparing ? <TestResponseForm key={results.revision.id} flowId={flowId} revisionId={results.revision.id} onSaved={() => {
        setTesting(false)
        setTestSaved(true)
        setResponseFilter({})
        setRefresh(value => value + 1)
      }} /> : null}
      {results && !comparing && results.heldResponses > 0 ? <p className="status-note">{results.heldResponses} {results.heldResponses === 1 ? 'response waits' : 'responses wait'} for your review and {results.heldResponses === 1 ? 'is' : 'are'} not in these results. <a className="quiet-button focus-ring" href="#quarantine-title">Go to the review</a></p> : null}
      {selectedRevision === undefined && results && results.responsesOnOtherRevisions > 0 ? <p className="status-note">{results.responsesOnOtherRevisions} earlier {results.responsesOnOtherRevisions === 1 ? 'response is' : 'responses are'} kept with an earlier version of this form or its import. This page shows the current version only. <button className="quiet-button focus-ring" type="button" onClick={() => selectRevision('all')}>Show all responses</button></p> : null}
      {testSaved ? <p className="status-note" role="status">Test response recorded. It’s marked in Results.</p> : null}
      {comparing ? <RevisionComparison key={`${flowId}:${refresh}`} flowId={flowId} onClose={() => setComparing(false)} /> : null}
      {unpublished ? <section className="quiet-panel results-unpublished"><h2 className="display">Not published yet</h2><Link className="primary-button focus-ring" to="/app/flows/$flowId/builder" params={{ flowId }}>Open builder</Link></section> : null}
      {error && !unpublished ? <LoadProblem heading="h2" message={error.message} notFound={error.notFound} retryLabel="Retry results" onRetry={() => setRefresh((value) => value + 1)} /> : null}
      {!results && !error && !unpublished ? <p className="status-note">Loading results…</p> : null}
      {results && timeZone && !comparing ? <>
      {busy ? <p role="status">Updating the combined results selection…</p> : null}
      {!busy && !error ? <>
      <QuestionResults key={refresh} questions={questions} flowId={flowId} filter={filter} revisions={selectedRevision === 'all' ? revisions : undefined}>
        {devices ? <DeviceSplit report={devices} /> : <p aria-busy="true">Loading device split…</p>}
      </QuestionResults>
      <p><Link className="quiet-button focus-ring" to="/app/actions/new" search={{ flowId, revisionId: results.revision.id }}>Turn these results into an action</Link></p>
      <ResultMetrics results={results} />
      </> : null}
      <p className="muted">Traffic panel: revision {results.revision.number}. Its view-based rates are unfiltered by response filters.</p>
      <TrafficPanel key={`traffic:${results.revision.id}`} flowId={flowId} revisionId={results.revision.id} />
      <CollectorComparison flowId={flowId} />
      {revisions.find(revision => revision.id === results.revision.id) ? <CrosstabPanel key={`crosstab:${results.revision.id}`} flowId={flowId} revision={revisions.find(revision => revision.id === results.revision.id)!} questions={questions.filter(question=>question.revisionId===results.revision.id)} onSelection={setCrossing} /> : null}
      <SavedReports key={`saved:${results.revision.id}`} flowId={flowId} revisionId={results.revision.id} filter={filter} questions={questions.filter(question=>question.revisionId===results.revision.id)} crossing={crossing} />
      <TrendsPanel key={`trends:${results.revision.id}`} flowId={flowId} questions={questions.filter(question=>question.revisionId===results.revision.id)} timeZone={timeZone} revisionId={results.revision.id} />
      <ResponseLedger key={`${results.revision.id}:${refresh}`} flowId={flowId} timeZone={timeZone} questions={questions} filter={filter} onFilterChange={setResponseFilter} onChanged={() => setRefresh((value) => value + 1)} exportSlot={exportSlot} />
      <QuarantineReview key={`quarantine:${results.revision.id}`} revisionId={results.revision.id} timeZone={timeZone} questions={questions.filter(question=>question.revisionId===results.revision.id)}
        elsewhere={results.heldOnOtherRevisions} onShow={selectRevision} onChanged={() => setRefresh((value) => value + 1)} />
      <div className="results-notifications"><NotificationsPanel flowId={flowId} timeZone={timeZone} decisions={refresh} /></div>
      </> : null}
    </section>
  )
}
