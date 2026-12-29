import { sharedWording } from '../../../shared/sharedWording'
import { PublishedHelp } from './PublishedHelp'
import { ResponseVersions } from './ResponseVersions'
import { CalculatedValues } from './CalculatedValues'
import { ConsentRecords } from './ConsentRecords'
import { PaymentBadge, PaymentRecord } from '../../payments/ui'
import { HiddenFieldFilter } from './HiddenFieldFilter'
import { CodingPanel } from '../../coding'
import { LedgerSearch, SearchHighlight } from './LedgerSearch'
import { WorkflowFields, useSubmissionOptions } from '../../submissions'
import { FilterBar } from '../../../shared/ui/FilterBar'
import { ledgerChips, sourceLabels } from './ledgerChips'
import { keepIfSame, useQuietRefresh } from '../../../shared/ui/useQuietRefresh'
import { systemCollectorId, type Collector, type CollectorSource } from '../../collectors'
import { downloadResponses } from './download'
import { answerFilterQuestions, StructuredAnswerFilter } from './StructuredAnswerFilter'
import { civilParts } from '../../../shared/civilTime'
import { dayBoundary } from '../../../shared/timeZone'
import { Fragment, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { createPortal } from 'react-dom'
import { api, reportingApi, type Ledger, type LedgerFilter, type QuestionReport, type ExportFormat } from '../../../app/api'
import { shortDateTime } from '../../../shared/ui/shortDate'


/** What a ledger row says beyond its time: only what differs from the default (a direct-link response linked to no contact). */
function rowFacts(response: Ledger['responses'][number], flowId: string) {
  if (response.test) return ['Test response']
  const source = sourceLabels[response.source] ?? response.source
  const named = response.collector.id !== systemCollectorId(flowId, response.source as CollectorSource) && response.collector.name !== source
  return [response.identityMode === 'identified' ? 'Identified' : undefined, response.source === 'direct' ? undefined : source, named ? response.collector.name : undefined].filter((fact): fact is string => Boolean(fact))
}

/** `exportSlot` is the results header's place for a second pair of export buttons; both pairs export the ledger's current filter. */
export function ResponseLedger({ flowId, timeZone, questions, onChanged, exportSlot, filter, onFilterChange: setFilter }: { filter: LedgerFilter; onFilterChange: Dispatch<SetStateAction<LedgerFilter>>; flowId: string; timeZone: string; questions: QuestionReport[]; onChanged: () => void; exportSlot?: HTMLElement | null }) {
  const [collectors,setCollectors]=useState<Collector[]>([])
  useEffect(()=>{let active=true;void fetch(`/api/app/flows/${flowId}/collectors`).then(async response=>{if(!response.ok)throw new Error('Collectors could not load.');return response.json() as Promise<Collector[]>}).then(value=>{if(active)setCollectors(value)}).catch(reason=>{if(active)setError((reason as Error).message)});return()=>{active=false}},[flowId])
  const [history,setHistory] = useState<number[]>([])
  const [ledger, setLedger] = useState<Ledger>()
  const [contextRevisions, setContextRevisions] = useState<Ledger['revisions']>([])
  const [error, setError] = useState<string>()
  const [includeAutomatedExclusions, setIncludeAutomatedExclusions] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [exportNotice, setExportNotice] = useState<string>()
  const [selected, setSelected] = useState<string>()
  const [erasing, setErasing] = useState<string>()
  const [confirmErase, setConfirmErase] = useState<string>()
  const erase = async (id: string) => {
    setErasing(id); setError(undefined)
    try { await api.eraseReleasedResponse(id); setConfirmErase(undefined); setSelected(undefined); load(); onChanged() }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'The response could not be erased.'); load(false) }
    finally { setErasing(undefined) }
  }
  const requestVersion = useRef(0)
  const load = (clearError = true) => {
    const version = ++requestVersion.current
    if (clearError) setError(undefined)
    setLedger(undefined)
    reportingApi.ledger(flowId, filter).then((result) => { if (requestVersion.current === version) { setLedger(result); setContextRevisions(result.revisions) } }).catch((reason: unknown) => {
      if (requestVersion.current === version) setError(reason instanceof Error ? reason.message : 'The ledger could not load.')
    })
  }
  useEffect(() => { setContextRevisions([]) }, [flowId])
  const filterScope = JSON.stringify({...filter,offset:undefined})
  useEffect(() => { setHistory([]) }, [flowId,filterScope])
  useEffect(() => { load(); return () => { requestVersion.current++ } }, [flowId, filter])
  useQuietRefresh(async () => {
    const result = await reportingApi.ledger(flowId, filter)
    setLedger(current => current ? keepIfSame(current, result, ['cutoff']) : current); setContextRevisions(current => keepIfSame(current, result.revisions))
  })
  const exportResponses = async (format: ExportFormat) => {
    setExporting(true); setError(undefined); setExportNotice(undefined)
    try {
      const result = await downloadResponses(flowId, { ...filter, offset: undefined }, format, includeAutomatedExclusions)
      setExportNotice(`${result.total} ${includeAutomatedExclusions ? 'responses' : 'released responses'} exported at ${result.cutoff}. ${result.includedQuarantined} automated exclusions included; ${result.excludedQuarantined} quarantined responses excluded.${filter.revisionId && contextRevisions.length > 1 ? ` This file holds revision ${contextRevisions.find(revision => revision.id === filter.revisionId)?.number ?? ''} only. Answers to other revisions, including answers you imported, are not in it. To export them too, choose All published revisions under Published revision.` : ''}`)
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Export failed.') } finally { setExporting(false) }
  }
  const hiddenFields = contextRevisions.filter(revision => !filter.revisionId || revision.id === filter.revisionId).flatMap(revision => revision.hiddenFields).filter((field, index, fields) => fields.findIndex(candidate => candidate.id === field.id) === index)
  const calculations = contextRevisions.filter(revision => !filter.revisionId || revision.id === filter.revisionId).flatMap(revision => revision.calculations).filter((calculation, index, values) => values.findIndex(candidate => candidate.id === calculation.id) === index)
  const calculation = calculations.find(value => `variable:${value.id}` === filter.answerStepId)
  const hiddenField = hiddenFields.find(field => `hidden:${field.id}` === filter.answerStepId)
  const showRevision = !filter.revisionId && contextRevisions.length > 1
  const filterQuestions = answerFilterQuestions(questions)
  const answerQuestion = filterQuestions.find(question => question.id === filter.answerStepId)
  const time = (value: string) => shortDateTime(value, timeZone)
  const { options: workflowOptions, error: optionsError } = useSubmissionOptions(flowId)
  const chips = ledgerChips({ filter, onChange: setFilter, options: workflowOptions, collectors, questions: filterQuestions, hiddenFields, calculations, timeZone })
  const exportButtons = <><button className="secondary-button focus-ring" disabled={exporting} onClick={() => exportResponses('json')} type="button">Export JSON</button><button className="secondary-button focus-ring" disabled={exporting} onClick={() => exportResponses('csv')} type="button">Export CSV</button><button className="secondary-button focus-ring" disabled={exporting} onClick={() => exportResponses('xlsx')} type="button">Export XLSX</button><button className="secondary-button focus-ring" disabled={exporting} onClick={() => exportResponses('sav')} type="button">Export SPSS</button></>
  return <><section className="panel results-card ledger" aria-labelledby="ledger-title">
    {exportSlot ? createPortal(exportButtons, exportSlot) : null}
    <header className="toggle-row"><div><p className="eyebrow">Individual responses</p><h2 id="ledger-title" className="display">Response ledger</h2><p className="muted">These response filters combine with Published revision and apply to the summary, answer summaries, device split, ledger and exports. Answers keep the question and revision that asked them.</p></div><div className="builder-actions">{exportButtons}</div></header>
    <label className="toggle-row" style={{ minHeight: 44, justifyContent: 'flex-start', gap: '.75rem' }}><input type="checkbox" checked={includeAutomatedExclusions} disabled={exporting} onChange={event => setIncludeAutomatedExclusions(event.target.checked)} />Include automated exclusions in exports</label>
    <p className="muted">Exports normally contain released responses only. This option also includes retained bot-check and minimum-time exclusions, labelled with their state and reason. It does not release them or change results.</p>
    <LedgerSearch value={filter.search} onSearch={search => setFilter(current => ({ ...current, offset: 0, search }))} />
    <FilterBar chips={chips} onClear={() => setFilter({})} clearLabel="Clear response filters"><div className="ledger-filters"><label className="inspector-field">Device class<select aria-label="Device class" className="text-input" value={filter.deviceClass ?? ''} onChange={event => setFilter(current => ({...current, offset:0, deviceClass:event.target.value as LedgerFilter['deviceClass'] || undefined}))}><option value="">All device classes</option><option value="mobile">Mobile</option><option value="tablet">Tablet</option><option value="desktop">Desktop</option><option value="unknown">Unknown</option></select></label>{optionsError ? <p role="alert">{optionsError}</p> : workflowOptions ? <WorkflowFields options={workflowOptions} value={filter} onChange={setFilter} /> : <p>Loading workflow filters…</p>}<label className="inspector-field">Collector<select aria-label="Collector" className="text-input" value={filter.collectorId ?? ''} onChange={event=>setFilter(current=>({...current,offset:0,collectorId:event.target.value || undefined}))}><option value="">All collectors</option>{collectors.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}</select></label><label className="inspector-field">Source<select aria-label="Source" className="text-input" value={filter.source ?? ''} onChange={(event) => setFilter((current) => ({ ...current, offset: 0, source: event.target.value as LedgerFilter['source'] || undefined }))}><option value="">All sources</option><option value="direct">Direct link</option><option value="embed">Embed</option><option value="invitation">Invitation</option><option value="unknown">Historical source unavailable</option><option value="imported">Imported</option></select></label><label className="inspector-field">Participant status<select aria-label="Participant status" className="text-input" value={filter.participantStatus ?? ''} onChange={event => setFilter(current => ({ ...current, offset: 0, participantStatus: event.target.value as LedgerFilter['participantStatus'] || undefined }))}><option value="">All participants and anonymous</option><option value="eligible">Eligible</option><option value="opted-out">Opted out</option><option value="bounced">Bounced</option></select></label><label className="inspector-field">Submitted from<input className="text-input" type="date" value={filter.from ? civilParts(new Date(filter.from), timeZone).day : ''} onChange={(event) => setFilter((current) => ({ ...current, offset: 0, from: event.target.value ? dayBoundary(event.target.value, timeZone) : undefined }))} /></label><label className="inspector-field">Submitted through<input className="text-input" type="date" value={filter.to ? civilParts(new Date(filter.to), timeZone).day : ''} onChange={(event) => setFilter((current) => ({ ...current, offset: 0, to: event.target.value ? dayBoundary(event.target.value, timeZone, true) : undefined }))} /></label><label className="inspector-field">Question, hidden field or calculation<select className="text-input" value={filter.answerStepId ?? ''} onChange={(event) => setFilter((current) => ({ ...current, offset: 0, answerStepId: event.target.value || undefined, answerValue: undefined }))}><option value="">Any answer</option>{filterQuestions.filter((question) => ['email', 'single_choice', 'multiple_choice', 'rating', 'priority', 'dropdown', 'yes_no', 'consent', 'number', 'date', 'nps', 'csat', 'ces', 'emoji_rating', 'thumbs_rating'].includes(question.questionType ?? '')).map((question) => <option value={question.id} key={question.id}>{question.prompt}</option>)}{hiddenFields.length ? <optgroup label="Hidden fields">{hiddenFields.map(field => <option key={field.id} value={`hidden:${field.id}`}>{field.name} · hidden</option>)}</optgroup> : null}{calculations.length ? <optgroup label="Calculated values">{calculations.map(value => <option key={value.id} value={`variable:${value.id}`}>{value.name} · calculated</option>)}</optgroup> : null}</select></label>{calculation ? <HiddenFieldFilter field={calculation} label="Calculated value equals" value={filter.answerValue} onChange={answerValue => setFilter(current => ({ ...current, offset: 0, answerValue }))} /> : null}{hiddenField ? <HiddenFieldFilter field={hiddenField} value={filter.answerValue} onChange={answerValue => setFilter(current => ({ ...current, offset: 0, answerValue }))} /> : null}{answerQuestion ? <StructuredAnswerFilter question={answerQuestion} value={filter.answerValue} onChange={answerValue => setFilter(current => ({ ...current, offset: 0, answerValue }))} /> : null}</div></FilterBar>
    {error ? <p className="status-note" data-tone="error" role="alert">{error}</p> : null}{exportNotice ? <p className="status-note" role="status">{exportNotice}</p> : null}
    {!ledger ? <p>Loading released responses…</p> : <><p className="muted" aria-live="polite">{ledger.total} matching completed responses · dates displayed in {timeZone}</p>{!ledger.responses.length ? <p>No released response matches this filter.</p> : <div className="ledger-list">{ledger.responses.map((response) => <article className={selected === response.id ? 'ledger-row ledger-row--open' : 'ledger-row'} key={response.id}><p className="ledger-row__when">{time(response.completedAt)}{showRevision ? ` · Revision ${response.revisionNumber}` : null}{rowFacts(response, flowId).map((fact, index) => <Fragment key={index}> · {fact}</Fragment>)}{response.payment ? <> · <PaymentBadge payment={response.payment} /></> : null}</p>{selected !== response.id ? <p className="ledger-row__answers"><SearchHighlight search={filter.search} text={[...response.answers].sort((a, b) => a.position - b.position).map(answer => answer.displayValue).filter(Boolean).join(' · ') || 'No answers recorded'} /></p> : null}<button className="quiet-button focus-ring ledger-row__toggle" aria-expanded={selected === response.id} type="button" onClick={() => setSelected(selected === response.id ? undefined : response.id)}>View answers</button>{selected === response.id ? <>
        {!showRevision ? <p className="muted">Revision {response.revisionNumber}</p> : null}
        <p className="muted">Response ID <code style={{ overflowWrap: 'anywhere' }}>{response.id}</code></p>
        <p className="muted">Started: {response.startedAt ? time(response.startedAt) : 'Not recorded by the earlier runtime'}. Submitted: {time(response.completedAt)}.</p><p><SearchHighlight search={filter.search} text={response.verifiedEmail ? `Verified email: ${response.verifiedEmail}` : response.verifiedSubject ? `Verified app account: ${response.verifiedSubject}` : response.participant ? `Invited participant: ${response.participant.name ?? 'Erased'} · ${response.participant.email ?? 'No address retained'}` : response.identityMode === 'identified' ? 'Identified response · link-supplied identity is unverified' : 'Not linked to a contact'} /></p>{response.discardedParameters ? <p className="muted">{response.discardedParameters} supplied parameter values discarded.</p> : null}{response.hiddenFields.length ? <><p className="muted">Hidden fields · link-supplied, unverified</p><dl>{response.hiddenFields.map(field => <div className="ledger-answer" key={field.id}><dt><strong>{field.name}</strong></dt><dd style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}><SearchHighlight search={filter.search} text={String(field.value)} /></dd></div>)}</dl></> : null}<CalculatedValues values={response.calculations} search={filter.search} /><ResponseVersions responseId={response.id} time={time}/><ConsentRecords records={response.consents} time={time} />{response.payment ? <PaymentRecord payment={response.payment} time={time} /> : null}
        <LedgerAnswers response={response} questions={questions} search={filter.search} />
        <button className="secondary-button focus-ring" style={{ marginTop: '1rem', minHeight: 44, color: 'var(--danger)' }} type="button" disabled={Boolean(erasing)} onClick={() => setConfirmErase(response.id)}>Erase response</button>{confirmErase === response.id ? <div className="status-note" role="alert"><p>Permanently erase the response submitted {time(response.completedAt)}, all its answers and pending effects? Completed totals and answer reports will update. The stored device class is erased too. Anonymous start and device counts remain. Only an anonymous audit fact is retained.{response.payment && ['paid', 'partially_refunded'].includes(response.payment.state) ? ' The order leaves your payment totals and its place counts as free again. Nothing is refunded.' : ''}</p><div className="builder-actions"><button className="quiet-button focus-ring" style={{ minHeight: 44 }} type="button" disabled={Boolean(erasing)} onClick={() => setConfirmErase(undefined)}>Keep response</button><button className="secondary-button focus-ring" style={{ minHeight: 44, color: 'var(--danger)' }} type="button" disabled={Boolean(erasing)} onClick={() => erase(response.id)}>{erasing === response.id ? 'Erasing…' : 'Confirm erasure'}</button></div></div> : null}</> : null}</article>)}</div>}<div className="builder-actions ledger-pages"><button className="quiet-button focus-ring" style={{ minHeight: 44 }} disabled={(filter.offset ?? 0) === 0} type="button" onClick={() => { const previous=history.at(-1) ?? 0; setHistory(current=>current.slice(0,-1)); setFilter(current=>({...current,offset:previous})) }}>Previous responses</button><span>{ledger.total ? (filter.offset ?? 0) + 1 : 0}–{Math.min((filter.offset ?? 0) + ledger.responses.length, ledger.total)} / {ledger.total}</span><button className="quiet-button focus-ring" style={{ minHeight: 44 }} disabled={(filter.offset ?? 0) + ledger.responses.length >= ledger.total} type="button" onClick={() => { setHistory(current=>[...current,filter.offset ?? 0]); setFilter(current=>({...current,offset:(current.offset ?? 0)+ledger.responses.length})) }}>Next responses</button></div></>}
  </section><CodingPanel flowId={flowId} timeZone={timeZone} onChanged={()=>load(false)} filter={filter} onCodeFilter={codeId=>setFilter(current=>({...current,offset:0,codeId}))} /></>
}

function LedgerAnswers({ response, questions, search }: { response: Ledger['responses'][number]; questions: QuestionReport[]; search?: string }) {
  const wording = sharedWording(questions.filter(question => question.revisionId === response.revisionId))
  const rows = [
    ...response.answers.map(answer => ({
      ...answer, display: `${answer.displayValue || 'Empty answer'}${answer.prefill ? ` · Prefilled (${answer.prefill})` : ''}`,
    })),
    ...response.omittedQuestions.map(question => ({ ...question, display: 'Not answered · skipped or optional' })),
  ]
  return <dl>{rows.sort((a, b) => a.position - b.position).map(answer => <div key={answer.stepId} className="ledger-answer">
    <dt>
      <strong>{answer.position + 1}. {answer.label}</strong>
      <PublishedHelp text={answer.helperText && wording(answer.helperText)} />
    </dt>
    <dd style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}><SearchHighlight search={search} text={answer.display} /></dd>
  </div>)}</dl>
}
