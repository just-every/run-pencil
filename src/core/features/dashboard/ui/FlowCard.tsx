import { BarChart3, CreditCard, PencilLine } from 'lucide-react'
import { Link, useNavigate, useRouter } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'
import { useProtectUnsavedChanges } from '../../../shared/ui/UnsavedChanges'
import { api, type DashboardFlow } from '../../../app/api'
import { shortDateTime } from '../../../shared/ui/shortDate'

export function FlowCard({ flow, timeZone, refreshing = false, onSavingChange }: { flow: DashboardFlow & { hasUnpublishedChanges?: boolean }; timeZone: string; refreshing?: boolean; onSavingChange?: (id: string, busy: boolean) => void }) {
  const navigate = useNavigate()
  const router = useRouter()
  const [duplicating, setDuplicating] = useState(false)
  const [copyTitle, setCopyTitle] = useState(`${flow.title} copy`)
  const [copySlug, setCopySlug] = useState(`${flow.slug}-copy`)
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)
  useEffect(() => { onSavingChange?.(flow.id, busy); return () => { onSavingChange?.(flow.id, false) } }, [busy, flow.id, onSavingChange])
  const mounted = useRef(true)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  const markSaved = useProtectUnsavedChanges(busy || (duplicating && (copyTitle !== `${flow.title} copy` || copySlug !== `${flow.slug}-copy`)))
  const duplicate = async () => {
    setBusy(true); setError(undefined)
    try {
      const copy = await api.duplicateFlow(flow.id, { title: copyTitle, slug: copySlug })
      if (!mounted.current) return
      setDuplicating(false); markSaved()
      await router.invalidate({ filter: match => match.routeId === '/app/' })
      if (!mounted.current) return
      await navigate({ to: '/app/flows/$flowId/builder', params: { flowId: copy.id } })
    } catch (reason) { if (mounted.current) setError(reason instanceof Error ? reason.message : 'The flow could not be copied.') }
    finally { if (mounted.current) setBusy(false) }
  }
  const date = new Date(flow.lastActivityAt)
  const activity = Number.isNaN(date.valueOf()) ? 'No recorded change' : `Form last changed ${shortDateTime(date, timeZone)}`
  const draft = flow.status === 'draft'
  const { audience } = flow
  // Answers to earlier versions, imported ones too, are still here. Places are counted over all versions together.
  const earlier = flow.totalCompletedResponses - flow.completedResponses, places = flow.currentLimits
  const responses = (count: number, unpaid: number, kind = '') => count > 0 ? `${count} ${kind}${count === 1 ? 'response' : 'responses'}${unpaid > 0 ? `, ${unpaid} unpaid or refunded` : ''}` : undefined
  const meta = [
    flow.closedAtLimit ? 'Limit reached' : undefined,
    places?.targetCompletedResponses ? `${places.counted} of ${places.targetCompletedResponses} places taken${places.held ? `, ${places.held} held` : ''}` : undefined,
    flow.hasUnpublishedChanges ? 'Unpublished changes' : undefined,
    responses(flow.completedResponses, flow.unpaidResponses),
    responses(earlier, flow.totalUnpaidResponses - flow.unpaidResponses, 'earlier '),
    flow.heldResponses ? `${flow.heldResponses} ${flow.heldResponses === 1 ? 'waits' : 'wait'} for your review` : undefined,
    flow.closedItselfAt ? `Closed by itself ${shortDateTime(new Date(flow.closedItselfAt), timeZone)}` : undefined,
    flow.closedItselfAt && !flow.changedSinceClosing ? undefined : activity,
    audience.launchedParticipants === 0 ? undefined : audience.eligibleParticipants === 0 ? '0 / 0 eligible participants' : `${audience.completedParticipants ?? 0} / ${audience.eligibleParticipants} eligible participants completed`,
  ].filter(Boolean)
  return <article className="panel flow-card" data-status={flow.status}>
    <h2 className="display">{draft ? <Link className="focus-ring" to="/app/flows/$flowId/builder" params={{ flowId: flow.id }}>{flow.title}</Link> : <Link className="focus-ring" to="/app/flows/$flowId/results" params={{ flowId: flow.id }}>{flow.title}</Link>}</h2>
    <p className="muted flow-card-meta"><span className="flow-card-status" data-status={flow.status}>{flow.status[0].toUpperCase() + flow.status.slice(1)}</span>{meta.map(part => <span key={part}> · {part}</span>)}</p>
    <nav className="flow-card-actions" aria-label={`${flow.title} actions`}>
      <Link className={`${draft ? 'primary-button' : 'secondary-button'} focus-ring`} to="/app/flows/$flowId/builder" params={{ flowId: flow.id }}><PencilLine aria-hidden="true" size={15} /> {draft ? 'Edit form' : 'Builder'}</Link>
      <Link className="secondary-button focus-ring" to="/app/flows/$flowId/results" params={{ flowId: flow.id }}><BarChart3 aria-hidden="true" size={15} /> Results</Link>
      {flow.currentPrice || flow.earlierTookPayment ? <Link className="secondary-button focus-ring" to="/app/payments" search={{ form: flow.id }}><CreditCard aria-hidden="true" size={15} /> Payments</Link> : null}
      {flow.analysis ? <Link className="secondary-button focus-ring" to="/app/analysis/$runId" params={{ runId: flow.analysis.id }}>Analysis{flow.analysis.stale ? ' · Stale' : ''}</Link> : null}
      {!duplicating ? <button className="quiet-button focus-ring" disabled={refreshing} type="button" onClick={() => { setError(undefined); setDuplicating(true) }}>Duplicate flow</button> : null}
    </nav>
    {duplicating ? <form className="flow-card-copy" onSubmit={(event) => { event.preventDefault(); void duplicate() }}>
      <p className="muted">Copy questions and paths. Existing responses stay with the original.</p>
      <label className="inspector-field">Copy name<input disabled={busy || refreshing} required className="text-input" value={copyTitle} onChange={(event) => setCopyTitle(event.target.value)} /></label>
      <label className="inspector-field">Copy public link<input disabled={busy || refreshing} required maxLength={120} className="text-input" value={copySlug} onChange={(event) => setCopySlug(event.target.value)} /></label>
      {error ? <p className="status-note" data-tone="error" role="alert">{error}</p> : null}
      <div className="builder-actions">
        <button className="primary-button focus-ring" disabled={busy || refreshing} type="submit">{busy ? 'Copying…' : 'Create independent copy'}</button>
        <button className="quiet-button focus-ring" disabled={busy} type="button" onClick={() => { setDuplicating(false); setError(undefined); setCopyTitle(`${flow.title} copy`); setCopySlug(`${flow.slug}-copy`) }}>Cancel copy</button>
      </div>
    </form> : null}
  </article>
}
