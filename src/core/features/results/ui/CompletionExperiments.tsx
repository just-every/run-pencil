import { Link } from '@tanstack/react-router'
import { useEffect, useState, type FormEvent } from 'react'
import { api } from '../../../app/api'
import { LoadProblem, loadFailure, type LoadFailure } from '../../../app/ui/LoadProblem'
import type { CompletionExperiment, CompletionExperimentInput, CompletionProposal, ExperimentArm } from '../../../shared/completionExperiments'
import { keepIfSame, useQuietRefresh } from '../../../shared/ui/useQuietRefresh'

const proposalKey = (proposal: CompletionProposal) => `${proposal.baselineRevisionId}:${proposal.questionId}`
const seconds = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 })
const percent = new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 1 })

export function CompletionExperiments({ flowId, timeZone }: { flowId: string; timeZone: string }) {
  const [data, setData] = useState<Awaited<ReturnType<typeof api.completionExperiments>>>()
  const [loadError, setLoadError] = useState<LoadFailure>()
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    let active = true
    setLoadError(undefined)
    void api.completionExperiments(flowId).then(result => { if (active) setData(result) })
      .catch(reason => { if (active) setLoadError(loadFailure(reason, 'Completion experiments could not load.')) })
    return () => { active = false }
  }, [flowId, retry])

  async function refresh() {
    const result = await api.completionExperiments(flowId)
    setData(current => keepIfSame(current, result))
    setLoadError(undefined)
  }

  useQuietRefresh(refresh)

  return <section className="panel results-card" aria-labelledby="completion-experiments-title">
    <h2 className="display" id="completion-experiments-title">Completion A/B tests</h2>
    {loadError ? <LoadProblem heading="h2" message={loadError.message} notFound={loadError.notFound} retryLabel="Retry experiments" onRetry={() => setRetry(value => value + 1)} /> : null}
    {data ? <>
      <ExperimentProposal flowId={flowId} proposals={data.proposals} approve={async input => {
        await api.approveCompletionExperiment(flowId, input)
        setRetry(value => value + 1)
      }} />
      {data.experiments.map(experiment => <ExperimentResult key={experiment.id} experiment={experiment} timeZone={timeZone}
        choose={async revisionId => {
          await api.chooseCompletionWinner(flowId, experiment.id, revisionId)
          setRetry(value => value + 1)
        }} />)}
    </> : loadError ? null : <p role="status">Loading completion experiments…</p>}
  </section>
}

function ExperimentProposal({ flowId, proposals, approve }: { flowId: string; proposals: CompletionProposal[]; approve: (input: CompletionExperimentInput) => Promise<void> }) {
  const [selected, setSelected] = useState('')
  const [variantId, setVariantId] = useState('')
  const [startsPerVariant, setStarts] = useState('50')
  const [windowMinutes, setWindow] = useState('30')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const proposal = proposals.find(candidate => proposalKey(candidate) === selected) ?? proposals[0]
  const variant = proposal?.variants.find(candidate => candidate.id === variantId)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!proposal || !variant) return
    setBusy(true); setError(''); setMessage('')
    try {
      await approve({ baselineRevisionId: proposal.baselineRevisionId, variantRevisionId: variant.id, questionId: proposal.questionId,
        startsPerVariant: Number(startsPerVariant), windowMinutes: Number(windowMinutes) })
      setVariantId('')
      setMessage('Experiment approved. Share its direct link to enroll respondents.')
    } catch (reason) { setError(loadFailure(reason, 'The experiment could not be approved.').message) }
    finally { setBusy(false) }
  }

  return <>
    {message ? <p role="status">{message}</p> : null}
    {error ? <p className="status-note" data-tone="error" role="alert">{error}</p> : null}
    {proposal ? <form onSubmit={event => void submit(event)}>
      {proposals.length > 1 ? <label className="inspector-field">Suggested question
        <select className="text-input" value={proposalKey(proposal)} onChange={event => { setSelected(event.target.value); setVariantId(''); setError('') }}>
          {proposals.map(item => <option key={proposalKey(item)} value={proposalKey(item)}>Revision {item.baselineNumber} · {item.prompt}</option>)}
        </select>
      </label> : null}
      <p><strong>Suggested edit</strong> Make “{proposal.prompt}” optional.</p>
      {proposal.reached > 0 ? <p className="muted">{proposal.dropped} of {proposal.reached} sessions reached this question and dropped off here in revision {proposal.baselineNumber} ({percent.format(proposal.dropped / proposal.reached)}).</p> : null}
      {proposal.timing ? <p className="muted">Respondents took an average of {seconds.format(proposal.timing.meanSeconds)} seconds to move on from this question across {proposal.timing.exits} measured visits.</p> : null}
      {proposal.straightLiningFlags >= 5 ? <p className="muted">{proposal.straightLiningFlags} responses in quarantine chose the same answer in every row of this question.</p> : null}
      <p>Turn off Required for this question in the builder, then publish the revision with just that change.</p>
      <Link className="secondary-button focus-ring" to="/app/flows/$flowId/builder" params={{ flowId }}>Open builder</Link>
      {proposal.variants.length ? <>
        <label className="inspector-field">Published variant
          <select className="text-input" required value={variant?.id ?? ''} onChange={event => setVariantId(event.target.value)}>
            <option value="">Choose a revision</option>
            {proposal.variants.map(item => <option key={item.id} value={item.id}>Revision {item.number}</option>)}
          </select>
        </label>
        <label className="inspector-field">Starts per revision
          <input className="text-input" type="number" required min={2} max={10000} value={startsPerVariant} onChange={event => setStarts(event.target.value)} />
        </label>
        <label className="inspector-field">Minutes to complete after starting
          <input className="text-input" type="number" required min={1} max={1440} value={windowMinutes} onChange={event => setWindow(event.target.value)} />
        </label>
        <p className="muted">Enrollment closes when both revisions reach the target. Results appear after the last respondent’s time window ends. Only submissions released within each respondent’s window count.</p>
        <button className="primary-button focus-ring" type="submit" disabled={!variant || busy}>{busy ? 'Approving…' : 'Approve and start experiment'}</button>
      </> : null}
    </form> : <p className="muted">Suggestions use drop-off, measured step time and straight-lining flags on required text and matrix questions.</p>}
  </>
}

function ExperimentResult({ experiment, timeZone, choose }: { experiment: CompletionExperiment; timeZone: string; choose: (revisionId: string) => Promise<void> }) {
  const [revisionId, setRevision] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  const winner = [experiment.baseline, experiment.variant].find(arm => arm.revisionId === experiment.winnerRevisionId)

  async function pick(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true); setError('')
    try { await choose(revisionId) }
    catch (reason) { setError(loadFailure(reason, 'The winner could not be saved.').message) }
    finally { setBusy(false) }
  }

  async function copy() {
    setError('')
    try { await navigator.clipboard.writeText(new URL(experiment.path, window.location.origin).href); setCopied(true) }
    catch { setError('Copy the address from the experiment link.') }
  }

  return <section className="quiet-panel">
    <h3>{experiment.prompt} · Revisions {experiment.baseline.revisionNumber} and {experiment.variant.revisionNumber}</h3>
    <p><a href={experiment.path}>Open experiment link</a> <button className="quiet-button focus-ring" type="button" onClick={() => void copy()}>Copy link</button>{copied ? <span role="status"> Link copied.</span> : null}</p>
    {experiment.state === 'observing' && experiment.stopsAt
      ? <p>Enrollment is full. Results are available after <time dateTime={experiment.stopsAt}>{new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short', timeZone }).format(new Date(experiment.stopsAt))}</time> ({timeZone}).</p> : null}
    {!experiment.publicOpen ? <p>The experiment link is closed because the form or an experiment revision is unavailable.</p> : null}
    {experiment.state === 'enrolling' && experiment.publicOpen ? <p>Enrolling · Target {experiment.startsPerVariant} starts per revision · {experiment.windowMinutes} minutes per start</p> : null}
    <ul>
      <ArmResult label="A" arm={experiment.baseline} />
      <ArmResult label="B" arm={experiment.variant} />
    </ul>
    {winner ? <p role="status">Revision {winner.revisionNumber} won.{experiment.publicOpen ? ' New respondents using the experiment link will get this revision.' : ''}</p> : null}
    {error ? <p className="status-note" data-tone="error" role="alert">{error}</p> : null}
    {experiment.resultsUnavailable ? <p>Completion rates are unavailable because this experiment has older submissions without retained attribution.</p> : null}
    {experiment.state === 'ready' && !experiment.resultsUnavailable ? <form onSubmit={event => void pick(event)}>
      <label className="inspector-field">Winning revision
        <select className="text-input" required value={revisionId} onChange={event => setRevision(event.target.value)}>
          <option value="">Choose a revision</option>
          <option value={experiment.baseline.revisionId}>Revision {experiment.baseline.revisionNumber}</option>
          <option value={experiment.variant.revisionId}>Revision {experiment.variant.revisionNumber}</option>
        </select>
      </label>
      <button className="primary-button focus-ring" type="submit" disabled={!revisionId || busy}>{busy ? 'Saving…' : 'Choose winner'}</button>
    </form> : null}
  </section>
}

function ArmResult({ label, arm }: { label: string; arm: ExperimentArm }) {
  return <li>
    <strong>{label} · Revision {arm.revisionNumber}</strong> · {arm.starts} starts
    {arm.result ? <> · {arm.result.completions} completions · {percent.format(arm.result.rate)} completion · 95% Wilson interval {percent.format(arm.result.interval.lower)}–{percent.format(arm.result.interval.upper)}</> : null}
  </li>
}
