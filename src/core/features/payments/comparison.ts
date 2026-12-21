import { ValidationError } from '../../shared/errors'
import { periodWindow } from '../../shared/payment-period'
import type { PeriodCharge, PeriodRefund, stripeClient } from './stripe'

/** Local movements examined per comparison, across every form in the workspace. */
const localLimit = 2000
const day = 86_400
type Local = { id: string; amount: number | null; livemode: number | null; intent: string | null; own: number }
type Owner = { slot: number; owner: string | null; ambiguous: number; capturedAt: string | null }
export type DifferenceKind = 'capture_not_at_provider' | 'charge_not_recorded' | 'capture_amount_differs' | 'capture_timing'
  | 'charge_incompatible' | 'refund_differs' | 'ambiguous_link' | 'recorded_without_provider_reference'
type Difference = { kind: DifferenceKind; paymentIntentId: string | null; recordedCents: number; providerCents: number }
type Side = { capture: number; refunds: number; incompatible: boolean; early: number }
const incomplete = 'Stripe period records could not be read completely, so nothing was compared. Try again or compare a single UTC day.'

/** The owner's comparison of Pencil's recorded movements with the provider's
 * charges and refunds created in the same UTC window, payment by payment.
 * Equal totals never imply a match: each linked payment intent is compared in
 * both directions, and unlinked account activity is only counted. */
export async function comparePeriod(db: D1Database, workspaceId: string, period: string, livemode: boolean, stripe: ReturnType<typeof stripeClient>) {
  const window = periodWindow(period)
  if (!window) throw new ValidationError('Choose a valid UTC day or month.')
  const start = Date.parse(window.start) / 1000, end = Date.parse(window.end) / 1000, mode = livemode ? 1 : 0
  const local = (await db.prepare(`SELECT m.id, CASE WHEN r.id IS NOT NULL THEN m.amount END AS amount,
      CASE WHEN r.id IS NOT NULL THEN p.livemode END AS livemode, CASE WHEN r.id IS NOT NULL THEN p.payment_intent_id END AS intent,
      r.id IS NOT NULL AS own
    FROM payment_movements m INDEXED BY payment_movements_order
    LEFT JOIN responses r ON r.id=m.response_id AND r.workspace_id=?
    LEFT JOIN response_payments p ON p.response_id=r.id
    WHERE m.occurred_at>=? AND m.occurred_at<? ORDER BY m.occurred_at, m.id LIMIT ?`)
    .bind(workspaceId, window.start, window.end, localLimit + 1).all<Local>()).results
  if (local.length > localLimit) throw new ValidationError('This period has too many recorded movements to compare at once. Compare a single UTC day.')
  let provider: { charges: PeriodCharge[]; refunds: PeriodRefund[] }
  try {
    // Charges from the day before count only as timing evidence for a capture recorded later.
    provider = await stripe.periodObjects(start - day, end, start, livemode)
  } catch { throw new ValidationError(incomplete) }

  const sides = new Map<string, Side>()
  const side = (intent: string) => sides.get(intent) ?? sides.set(intent, { capture: 0, refunds: 0, incompatible: false, early: 0 }).get(intent)!
  const recorded = { captures: { count: 0, cents: 0 }, refunds: { count: 0, cents: 0 }, adjustments: { count: 0, cents: 0 }, otherMode: 0 }
  const local_ = new Map<string, Side>()
  const differences: Difference[] = []
  let unreferenced = 0
  let pencil = 0
  for (const row of local) {
    if (!row.own) continue
    if (row.livemode !== mode) { if (row.livemode !== null) recorded.otherMode++; else unreferenced += row.amount ?? 0; continue }
    const amount = row.amount!, capture = row.id.startsWith('capture:') && amount > 0
    pencil += amount
    // A positive refund-side change is a reversal or correction, never a sale.
    const tally = capture ? recorded.captures : amount < 0 ? recorded.refunds : recorded.adjustments
    tally.count++; tally.cents += amount < 0 ? -amount : amount
    if (!row.intent) { unreferenced += amount; continue }
    const entry = local_.get(row.intent) ?? local_.set(row.intent, { capture: 0, refunds: 0, incompatible: false, early: 0 }).get(row.intent)!
    if (capture) entry.capture += amount
    else entry.refunds -= amount
  }
  if (unreferenced) differences.push({ kind: 'recorded_without_provider_reference', paymentIntentId: null, recordedCents: unreferenced, providerCents: 0 })

  for (const charge of provider.charges) {
    if (!charge.payment_intent) continue
    const usable = charge.status === 'succeeded' && charge.paid && charge.captured && charge.currency === 'usd' && charge.amount_captured === charge.amount
    if (charge.created < start) { if (usable) side(charge.payment_intent).early += charge.amount; continue }
    if (usable) side(charge.payment_intent).capture += charge.amount
    else if (charge.paid) side(charge.payment_intent).incompatible = true
  }
  for (const refund of provider.refunds) {
    if (refund.payment_intent && refund.status === 'succeeded' && refund.currency === 'usd') side(refund.payment_intent).refunds += refund.amount
  }
  // Resolve provider intents that Pencil did not record in this window,
  // across every order age, in bounded batches.
  const foreign = [...sides.keys()].filter(intent => !local_.has(intent))
  const owners = new Map<string, Owner>()
  for (let index = 0; index < foreign.length; index += 32) {
    const batch = foreign.slice(index, index + 32)
    const found = await db.prepare(`SELECT CAST(k.key AS INTEGER) AS slot,
        CASE WHEN r.id IS NOT NULL THEN p.response_id END AS owner,
        EXISTS (SELECT 1 FROM response_payments WHERE payment_intent_id=k.value LIMIT 1 OFFSET 1) AS ambiguous,
        CASE WHEN r.id IS NOT NULL THEN (SELECT min(occurred_at) FROM payment_movements c
          WHERE c.response_id=p.response_id AND c.id GLOB 'capture:*') END AS capturedAt
      FROM json_each(?) k
      LEFT JOIN response_payments p ON p.rowid=(SELECT rowid FROM response_payments WHERE payment_intent_id=k.value LIMIT 1)
        AND p.livemode=?
      LEFT JOIN responses r ON r.id=p.response_id AND r.workspace_id=?`)
      .bind(JSON.stringify(batch), mode, workspaceId).all<Owner>()
    for (const row of found.results) owners.set(batch[row.slot], row)
  }
  // Pencil's own refund bookings name a refund or event, not always the
  // provider refund. Compare refund money per payment intent only.
  let providerPaid = 0, providerRefunded = 0, unlinkedCharges = 0, unlinkedRefunds = 0
  const providerSideCount = (intent: string) => ({ charges: provider.charges.filter(c => c.payment_intent === intent && c.created >= start).length, refunds: provider.refunds.filter(r => r.payment_intent === intent).length })
  for (const [intent, theirs] of sides) {
    const ours = local_.get(intent)
    if (!ours) {
      const owner = owners.get(intent)
      if (owner?.ambiguous && owner.owner) { differences.push({ kind: 'ambiguous_link', paymentIntentId: intent, recordedCents: 0, providerCents: theirs.capture - theirs.refunds }); continue }
      if (!owner?.owner) {
        const counted = providerSideCount(intent)
        unlinkedCharges += counted.charges; unlinkedRefunds += counted.refunds
        continue
      }
      const after = owner.capturedAt && owner.capturedAt >= new Date(end * 1000).toISOString() && owner.capturedAt < new Date((end + day) * 1000).toISOString()
      if (theirs.capture) differences.push({ kind: after ? 'capture_timing' : 'charge_not_recorded', paymentIntentId: intent, recordedCents: 0, providerCents: theirs.capture })
      if (theirs.incompatible) differences.push({ kind: 'charge_incompatible', paymentIntentId: intent, recordedCents: 0, providerCents: 0 })
      if (theirs.refunds) differences.push({ kind: 'refund_differs', paymentIntentId: intent, recordedCents: 0, providerCents: theirs.refunds })
    }
    providerPaid += theirs.capture; providerRefunded += theirs.refunds
  }
  for (const [intent, ours] of local_) {
    const theirs = sides.get(intent) ?? { capture: 0, refunds: 0, incompatible: false, early: 0 }
    if (ours.capture !== theirs.capture) {
      const kind: DifferenceKind = theirs.incompatible ? 'charge_incompatible' : !theirs.capture && ours.capture && theirs.early === ours.capture ? 'capture_timing'
        : !theirs.capture ? 'capture_not_at_provider' : !ours.capture ? 'charge_not_recorded' : 'capture_amount_differs'
      differences.push({ kind, paymentIntentId: intent, recordedCents: ours.capture, providerCents: theirs.capture })
    }
    if (ours.refunds !== theirs.refunds) differences.push({ kind: 'refund_differs', paymentIntentId: intent, recordedCents: ours.refunds, providerCents: theirs.refunds })
  }
  return {
    period, timezone: 'UTC', mode: livemode ? 'live' : 'test', window,
    status: differences.length ? 'differences' : 'matched', coverage: 'linked_subset',
    pencil, recorded, providerPaid, providerRefunded, providerNet: providerPaid - providerRefunded,
    unlinked: { charges: unlinkedCharges, refunds: unlinkedRefunds },
    differences, mismatch: differences.length > 0 || pencil !== providerPaid - providerRefunded,
    gap: 'Compares Pencil’s recorded movements with Stripe charges and refunds created in this UTC window, one payment intent at a time. Upgraded historical rows are dated by their last change. Unlinked account activity is counted, never matched. A match is not settlement, revenue or payout.',
  }
}
