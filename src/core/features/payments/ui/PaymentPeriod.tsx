import { useEffect, useRef, useState } from 'react'
import { formatUsd } from '../../../shared/payments'
import { movementCategoryLabels, periodCsv, type PeriodMode, type PeriodPage, type PeriodRow, type PeriodSummary } from '../../../shared/payment-period'

type Form = { id: string; title: string; currentPublishedRevisionId: string | null }
type Page = PeriodPage & { rows: PeriodRow[] }
/** Parts of up to 256 recorded movements each. A larger window is refused whole, never cut short. */
const maxParts = 128
const signed = (cents: number) => (cents < 0 ? '−' : '') + formatUsd(Math.abs(cents))

async function post(selection: object, continuation?: string): Promise<Page> {
  const response = await fetch('/api/app/payments/period', { method: 'POST', credentials: 'same-origin',
    headers: { 'content-type': 'application/json' }, body: JSON.stringify({ selection, ...(continuation ? { continuation } : {}) }) })
  const body = await response.json().catch(() => ({})) as Page & { message?: string }
  if (!response.ok) throw new Error(body.message ?? 'The recorded period could not be read.')
  return body
}

/** PAY-005 recorded money for a form, or one publication of it, by mode and UTC day or month.
 * Totals and the export appear only after every part was read at one change
 * generation. Any failure discards the partial ledger. */
export function PaymentPeriod({ form }: { form?: string }) {
  const [forms, setForms] = useState<Form[]>([])
  const [flowId, setFlowId] = useState(''), [revisionId, setRevisionId] = useState('')
  const [period, setPeriod] = useState(new Date().toISOString().slice(0, 7)), [mode, setMode] = useState<PeriodMode>('live')
  const [result, setResult] = useState<{ summary: PeriodSummary; rows: PeriodRow[] }>()
  const [notice, setNotice] = useState(''), [busy, setBusy] = useState(false)
  const request = useRef(0)
  useEffect(() => {
    void fetch('/api/app/dashboard', { credentials: 'same-origin' }).then(response => (response.ok ? response.json() : []) as Promise<Form[]>)
      .then((list: Form[]) => {
        const published = list.filter(form => form.currentPublishedRevisionId)
        setForms(published)
        // The form the owner came from, else the one that changed last.
        const start = published.find(({ id }) => id === form) ?? published[0]
        if (start) setFlowId(start.id)
      }).catch(() => setNotice('Forms could not be listed.'))
  }, [])
  // A changed selection never keeps an earlier result or a late reply.
  const reset = () => { request.current++; setResult(undefined); setNotice(''); setBusy(false) }
  const read = async () => {
    const mine = ++request.current
    setBusy(true); setResult(undefined); setNotice('')
    const selection = { flowId, ...(revisionId && { revisionId }), period, mode }
    const rows: PeriodRow[] = []
    try {
      let page = await post(selection), parts = 1
      while (true) {
        if (mine !== request.current) return
        rows.push(...page.rows)
        if (page.status === 'complete') { setResult({ summary: page, rows }); return }
        if (++parts > maxParts) throw new Error('This period has too many recorded movements to list here. Choose a UTC day.')
        page = await post(selection, page.next)
      }
    } catch (error) {
      if (mine === request.current) setNotice(`${error instanceof Error ? error.message : 'The recorded period could not be read.'} No partial totals are shown.`)
    } finally { if (mine === request.current) setBusy(false) }
  }
  const download = () => {
    if (!result) return
    const url = URL.createObjectURL(new Blob([periodCsv(result.rows, result.summary)], { type: 'text/csv;charset=utf-8' }))
    const link = Object.assign(document.createElement('a'), { href: url, download: `recorded-${result.summary.selection.period}-${result.summary.selection.mode}.csv` })
    link.click()
    URL.revokeObjectURL(url)
  }
  const summary = result?.summary
  return <section className="payment-period" aria-label="Recorded money by period">
    <h2>Recorded money by period</h2>
    <p>Pencil’s own recorded captures, refunds and corrections for one form, all its versions together, by UTC day or month. Not settlement, revenue or payout. Open orders and unresolved checkouts stay in the list below.</p>
    <form className="payments-tools" onSubmit={event => { event.preventDefault(); void read() }}>
      <label>Form<select aria-label="Form" className="text-input" value={flowId} required onChange={event => { setFlowId(event.target.value); setRevisionId(''); reset() }}>{forms.map(form => <option key={form.id} value={form.id}>{form.title}</option>)}</select></label>
      <label>One publication only (optional ID)<input aria-label="Publication" className="text-input" value={revisionId} onChange={event => { setRevisionId(event.target.value.trim()); reset() }} /></label>
      <label>UTC day or month<input aria-label="UTC day or month" className="text-input" value={period} required pattern="[0-9]{4}-[0-9]{2}(-[0-9]{2})?" onChange={event => { setPeriod(event.target.value); reset() }} /></label>
      <label>Mode<select aria-label="Mode" className="text-input" value={mode} onChange={event => { setMode(event.target.value as PeriodMode); reset() }}><option value="live">Live</option><option value="test">Test (simulated)</option></select></label>
      <button className="secondary-button focus-ring" disabled={busy || !flowId}>{busy ? 'Reading…' : 'Read recorded period'}</button>
    </form>
    {notice ? <p role="alert">{notice}</p> : null}
    {summary ? <div role="status" className="payment-period__result">
      <p><strong>{summary.selection.period} UTC · {summary.simulated ? 'Test mode, simulated' : 'Live mode'}</strong> · read {summary.observedAt.slice(0, 16).replace('T', ' ')} UTC</p>
      <dl className="payment-period__totals">
        <div><dt>Captured</dt><dd>{formatUsd(summary.captures.cents)} · {summary.captures.count}</dd></div>
        <div><dt>Refunded</dt><dd>{formatUsd(summary.refunds.cents)} · {summary.refunds.count}{summary.refunds.orderBeforePeriod.count ? ` (${formatUsd(summary.refunds.orderBeforePeriod.cents)} for earlier orders)` : ''}</dd></div>
        <div><dt>Refunds reversed</dt><dd>{formatUsd(summary.refundReversals.cents)} · {summary.refundReversals.count}</dd></div>
        <div><dt>Unclassified adjustments</dt><dd>{signed(summary.adjustments.cents)} · {summary.adjustments.count}</dd></div>
        <div><dt>Recorded net</dt><dd>{signed(summary.recordedNetCents)}</dd></div>
      </dl>
      {summary.unattributed.count ? <p>{summary.unattributed.count} recorded movements have no provable mode and are outside the net.</p> : null}
      {summary.lastChangeDated ? <p>{summary.lastChangeDated} upgraded historical movements are dated by their last change, not when money moved.</p> : null}
      {summary.underReview.cents ? <p>{signed(summary.underReview.cents)} from paid orders that wait for your review is not in these totals. It counts once you release them. <a href={`/app/flows/${encodeURIComponent(summary.selection.flowId)}/results`}>Go to the review</a></p> : null}
      {summary.excludedMovements ? <p>{summary.excludedMovements} movements belong to marked tests, imports or unreleased responses and are excluded.</p> : null}
      <p>Stripe comparison: not checked here. Erased orders leave no recorded movements.</p>
      <button type="button" className="secondary-button focus-ring" onClick={download}>Export recorded period</button>
      {result.rows.length ? <div className="payment-period__rows"><table><thead><tr><th>UTC date</th><th>Category</th><th>Amount</th><th>Timing</th></tr></thead>
        <tbody>{result.rows.map((row, index) => <tr key={index}><td>{row.date}</td><td>{movementCategoryLabels[row.category]}{row.orderBeforePeriod ? ' · earlier order' : ''}</td><td>{signed(row.cents)}</td><td>{row.basis === 'last_change' ? 'Last change' : row.basis === 'recorded_at' ? 'Recorded' : 'Provider event'}</td></tr>)}</tbody></table></div>
        : <p>No recorded movements in this period.</p>}
    </div> : null}
  </section>
}
