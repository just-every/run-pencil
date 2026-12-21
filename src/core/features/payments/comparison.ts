import { ForbiddenError, ValidationError } from '../../shared/errors'
import { periodWindow } from '../../shared/payment-period'
import { comparisonStore, type Delegation } from './comparison-store'
import { stripePeriod } from './stripe-period'
import type { stripeClient } from './stripe'

export type DifferenceKind = 'capture_not_at_provider' | 'charge_not_recorded' | 'capture_amount_differs' | 'capture_timing'
  | 'charge_incompatible' | 'refund_differs' | 'ambiguous_link' | 'recorded_without_provider_reference'
type Difference = { kind: DifferenceKind; paymentIntentId: string | null; recordedCents: number; providerCents: number }
const empty = () => ({ capture: 0, refunds: 0, incompatible: false, early: 0, charges: 0, returns: 0, foreignRefund: false })
type Side = ReturnType<typeof empty>
function side(map: Map<string, Side>, intent: string) {
  if (!map.has(intent)) map.set(intent, empty())
  return map.get(intent)!
}
function sum(a: number, b: number) {
  if (!Number.isSafeInteger(a + b)) throw new ValidationError('Payment amounts exceed the safe cents range.')
  return a + b
}

/** Same comparison in both directions. A delegated read restricts both
 * sides before totaling and never exposes this internal report directly. */
export async function comparePeriod(db: D1Database, workspaceId: string, period: string, livemode: boolean,
  connect: () => Promise<ReturnType<typeof stripeClient>>, delegation?: Delegation) {
  const window = periodWindow(period)
  if (!window) throw new ValidationError('Choose a valid UTC day or month.')
  const start = Date.parse(window.start) / 1000, end = Date.parse(window.end) / 1000, mode = Number(livemode)
  const store = comparisonStore(db, workspaceId, mode, window, delegation)
  const local = await store.movements()
  if (!local) return { status: 'acknowledged' as const }
  const recorded = { captures: { count: 0, cents: 0 }, refunds: { count: 0, cents: 0 }, adjustments: { count: 0, cents: 0 }, otherMode: 0 }
  const ours = new Map<string, Side>(), theirs = new Map<string, Side>()
  const differences: Difference[] = []
  const incomplete = new ValidationError('Stripe period records could not be read completely, so nothing was compared.' +
    (period.length === 7 ? ' Check the connection or choose a UTC day.' : ' Check the connection and review the records separately.'))
  let pencil = 0
  for (const row of local) {
    if (row.livemode !== mode && row.livemode !== null) { recorded.otherMode++; continue }
    const amount = row.amount, capture = row.id.startsWith('capture:') && amount > 0
    if (row.livemode === mode) {
      pencil = sum(pencil, amount)
      const tally = capture ? recorded.captures : amount < 0 ? recorded.refunds : recorded.adjustments
      tally.count++; tally.cents = sum(tally.cents, Math.abs(amount))
    }
    if (!row.intent || row.livemode === null) {
      if (delegation) throw incomplete
      differences.push({ kind: 'recorded_without_provider_reference', paymentIntentId: null, recordedCents: amount, providerCents: 0 })
      continue
    }
    const entry = side(ours, row.intent)
    if (capture) entry.capture = sum(entry.capture, amount)
    else entry.refunds = sum(entry.refunds, -amount)
  }
  const captures = new Set([...ours].filter(([, row]) => row.capture).map(([intent]) => intent))
  const provider = await stripePeriod(await connect(), start, end, livemode, store.check, captures).catch(error => {
    if (error instanceof ForbiddenError || error instanceof ValidationError) throw error
    throw incomplete
  })
  let providerPaid = 0, providerRefunded = 0
  const unlinked = { charges: 0, refunds: 0 }
  for (const charge of provider.charges) {
    if (!charge.payment_intent) { unlinked.charges++; continue }
    const entry = side(theirs, charge.payment_intent)
    const usable = charge.status === 'succeeded' && charge.paid && charge.captured && charge.currency === 'usd' && charge.amount_captured === charge.amount
    if (charge.created < start) { if (usable) entry.early = sum(entry.early, charge.amount); continue }
    entry.charges++
    if (usable) entry.capture = sum(entry.capture, charge.amount)
    else if (charge.paid) entry.incompatible = true
  }
  for (const refund of provider.refunds) {
    if (!refund.payment_intent) { unlinked.refunds++; continue }
    const entry = side(theirs, refund.payment_intent)
    entry.returns++
    if (refund.status !== 'succeeded') continue
    if (refund.currency !== 'usd') entry.foreignRefund = true
    else entry.refunds = sum(entry.refunds, refund.amount)
  }
  const intents = [...new Set([...theirs.keys(), ...ours.keys()])]
  const links = await store.links(intents, local)
  for (const paymentIntentId of intents) {
    const link = links.get(paymentIntentId), a = ours.get(paymentIntentId), b = theirs.get(paymentIntentId) ?? empty()
    if (!link) {
      if (a) throw incomplete
      unlinked.charges += b.charges; unlinked.refunds += b.returns
      continue
    }
    const diff = (kind: DifferenceKind, recordedCents: number, providerCents: number) =>
      differences.push({ kind, paymentIntentId, recordedCents, providerCents })
    if (link.ambiguous) {
      if (delegation) throw incomplete
      diff('ambiguous_link', (a?.capture ?? 0) - (a?.refunds ?? 0), b.capture - b.refunds)
      continue
    }
    if (b.foreignRefund) throw incomplete
    providerPaid = sum(providerPaid, b.capture); providerRefunded = sum(providerRefunded, b.refunds)
    const { capture, refunds } = a ?? empty()
    if (b.incompatible) diff('charge_incompatible', capture, b.capture)
    else if (capture !== b.capture) {
      const timing = (!b.capture && b.early === capture) || (!capture && link.later === b.capture)
      diff(timing ? 'capture_timing' : !b.capture ? 'capture_not_at_provider' :
        !capture ? 'charge_not_recorded' : 'capture_amount_differs', capture, b.capture)
    }
    if (refunds !== b.refunds) diff('refund_differs', refunds, b.refunds)
  }
  const providerNet = sum(providerPaid, -providerRefunded)
  if (!differences.length && pencil !== providerNet) throw incomplete
  return {
    period, timezone: 'UTC', mode: livemode ? 'live' : 'test', window,
    status: differences.length ? 'differences' as const : 'matched' as const, coverage: 'linked_subset',
    pencil, recorded, providerPaid, providerRefunded, providerNet, unlinked, differences, mismatch: differences.length > 0,
    gap: 'Compares Pencil’s recorded movements with Stripe charges and refunds created in this UTC window, one payment intent at a time. Upgraded historical rows are dated by their last change. Unlinked account activity is counted, never matched. A match is not settlement, revenue or payout.',
  }
}
