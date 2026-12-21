import { useState } from 'react'
import { formatUsd, paymentModeLabel, paymentStateLabels, supportCodePattern } from '../../../shared/payments'
import type { readPaymentAttempt } from '../support'
import './payments.css'

type Outcome = Awaited<ReturnType<typeof readPaymentAttempt>>
const amount = (value: number | null) => value === null ? 'Unknown' : formatUsd(value)

export function PaymentSupportPage() {
  const [code, setCode] = useState('')
  const [result, setResult] = useState<Outcome>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function check() {
    setBusy(true)
    setResult(undefined)
    setError('')
    try {
      const response = await fetch('/api/app/payments/support', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ supportCode: code }),
      })
      if (!response.ok) throw new Error()
      setResult(await response.json())
    } catch {
      setError('Could not check this attempt. Confirm owner access and the complete support code.')
    } finally { setBusy(false) }
  }
  return <section className="payments-page" aria-label="Payment support">
    <header><h1>Check one checkout</h1>
      <p>Use only the payment support code the buyer shared. Never ask for a private link or payment details.</p>
    </header>
    <form className="payments-tools" onSubmit={event => { event.preventDefault(); void check() }}>
      <label className="payment-support-code">Payment support code
        <input className="text-input" autoComplete="off" spellCheck={false} required pattern={supportCodePattern.source}
          disabled={busy} value={code} onChange={event => {
            setCode(event.target.value.trim().toUpperCase())
            setResult(undefined)
            setError('')
          }} />
      </label>
      <button className="primary-button focus-ring" disabled={busy}>{busy ? 'Checking…' : 'Check attempt'}</button>
    </form>
    <section role="status" className="payment-record payment-support-result">
      {error && <p>{error}</p>}
      {result && ('state' in result ? <>
        <h2>{result.evidence === 'recorded' ? 'Recorded outcome' : result.evidence === 'conflicting' ? 'Conflicting evidence' : 'Unresolved payment'}</h2>
        <p>{result.environment === 'live' ? 'Live' : 'Test mode · no real money'} · {result.mode && paymentModeLabel(result.mode)}</p>
        <p>Last recorded state · {result.state ? paymentStateLabels[result.state] : 'Unknown'}</p>
        {result.possibleLateSettlement && <p>An earlier event may indicate a late settlement. Collection is unconfirmed.</p>}
        {result.endedUnpaid && <p>This checkout has a verified unpaid end.</p>}
        {result.replaced && <p>This checkout was replaced. Any later checkout has its own code.</p>}
        <dl className="payment-summary">{([
          ['Quoted', result.quotedCents], ['Discount', result.discountCents], ['Tax', result.taxCents],
          ['Captured', result.capturedCents], ['Refunded', result.refundedCents],
        ] as const).map(([label, value]) => <div className="payment-summary__line" key={label}>
          <dt>{label}</dt><dd>{amount(value)}</dd>
        </div>)}</dl>
        {result.evidence !== 'recorded' && <p>Keep this on hold. Have the owner reconcile the original attempt before acting.</p>}
      </> : <p>No available record for this code. Do not infer that payment failed.</p>)}
    </section>
    <p>These are Pencil’s records only. Do not ask the buyer to pay again. A code or payment status gives no permission to contact anyone.</p>
  </section>
}
