import { useRef, useState } from 'react'
import { formatUsd } from '../../../shared/payments'

type Tally = { count: number; cents: number }
type Report = {
  period: string; mode: 'test' | 'live'; status: 'matched' | 'differences'; pencil: number
  recorded: { captures: Tally; refunds: Tally; adjustments: Tally; otherMode: number }
  providerPaid: number; providerRefunded: number; providerNet: number; unlinked: { charges: number; refunds: number }
  differences: Array<{ kind: string; paymentIntentId: string | null; recordedCents: number; providerCents: number }>; gap: string
}
const kinds: Record<string, string> = {
  capture_not_at_provider: 'Recorded capture with no Stripe charge in this window',
  charge_not_recorded: 'Stripe charge on a Pencil order that Pencil did not record in this window',
  capture_amount_differs: 'Captured amounts differ',
  capture_timing: 'Same charge, dated on different sides of the window boundary',
  charge_incompatible: 'Stripe charge is uncaptured, partially captured or not USD',
  refund_differs: 'Refunds differ for this payment',
  ambiguous_link: 'More than one Pencil order holds this payment',
  recorded_without_provider_reference: 'Recorded movements without a Stripe payment reference',
}
const signed = (cents: number) => (cents < 0 ? '−' : '') + formatUsd(Math.abs(cents))

/** The owner's Stripe comparison, separate from the recorded period view.
 * Equal totals never read as a match; each linked payment is compared. */
export function PaymentComparison() {
  const [period, setPeriod] = useState(new Date().toISOString().slice(0, 7))
  const [report, setReport] = useState<Report>(), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false)
  const request = useRef(0)
  const compare = async () => {
    const mine = ++request.current
    setBusy(true); setReport(undefined); setNotice('')
    try {
      const response = await fetch('/api/app/payments/reconcile', { method: 'POST', credentials: 'same-origin',
        headers: { 'content-type': 'application/json' }, body: JSON.stringify({ period }) })
      const body = await response.json().catch(() => ({})) as Report & { message?: string }
      if (mine !== request.current) return
      if (!response.ok) throw new Error(body.message ?? 'The comparison could not be completed.')
      setReport(body)
    } catch (error) {
      if (mine === request.current) setNotice(error instanceof Error ? error.message : 'The comparison could not be completed.')
    } finally { if (mine === request.current) setBusy(false) }
  }
  return <details><summary>Compare with Stripe</summary>
    <form className="payment-pricing" onSubmit={event => { event.preventDefault(); void compare() }}>
      <p>Only the installation owner can compare across all forms or refund. A comparison reads Stripe and changes nothing.</p>
      <label>UTC day or month<input aria-label="Comparison UTC day or month" className="text-input" value={period} required pattern="[0-9]{4}-[0-9]{2}(-[0-9]{2})?" onChange={event => { request.current++; setPeriod(event.target.value); setReport(undefined); setNotice(''); setBusy(false) }} /></label>
      <button className="secondary-button focus-ring" disabled={busy}>Compare period</button>
    </form>
    {notice ? <p role="alert">{notice}</p> : null}
    {report ? <div role="status">
      <p><strong>{report.status === 'matched' ? 'No differences found in linked Stripe activity.' : `${report.differences.length} differences: review these payments in Stripe.`}</strong> {report.period} UTC · {report.mode} mode</p>
      <p>Pencil recorded net {signed(report.pencil)} · Stripe linked charges {formatUsd(report.providerPaid)} · refunds {formatUsd(report.providerRefunded)} · net {signed(report.providerNet)}</p>
      {report.unlinked.charges || report.unlinked.refunds ? <p>Stripe also lists {report.unlinked.charges} charges and {report.unlinked.refunds} refunds that no Pencil order holds. They are counted only.</p> : null}
      {report.recorded.otherMode ? <p>{report.recorded.otherMode} recorded movements in the other mode are not compared.</p> : null}
      {report.differences.length ? <ul>{report.differences.map((item, index) => <li key={index}>{kinds[item.kind] ?? item.kind}{item.paymentIntentId ? <> · <code>{item.paymentIntentId}</code></> : null} · Pencil {signed(item.recordedCents)} · Stripe {signed(item.providerCents)}</li>)}</ul> : null}
      <p>{report.gap}</p>
    </div> : null}
  </details>
}
