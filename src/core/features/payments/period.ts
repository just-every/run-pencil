import type { D1Sql } from '../../../base/import-kit/src/d1/types'
import { ForbiddenError, NotFoundError, ValidationError } from '../../shared/errors'
import { periodRestart, periodWindow, type MovementBasis, type MovementCategory, type PeriodPage, type PeriodRow,
  type PeriodSelection, type PeriodSummary } from '../../shared/payment-period'
import { openCursor, sealCursor } from '../reporting'

/** Raw ledger rows examined per call, before eligibility filtering, plus one lookahead. */
export const periodBudget = 256
const lifetimeMs = 15 * 60_000
type Tally = [number, number]
type Sums = { capture: Tally; refund: Tally; earlier: Tally; reversal: Tally; adjustment: Tally; unattributed: Tally; review: Tally; excluded: number; lastChange: number }
type Cursor = {
  kind: 'payment-period-v2'; workspaceId: string; principal: string; selection: string
  generation: number; epoch: string; expires: number; at: string; id: string; sums: Sums
}
type Raw = {
  at: string; id: string; responseId: string | null; eligible: number | null; review: number; livemode: number | null
  amount: number | null; earlier: number | null; failedRefund: number | null
}

const empty = (): Sums => ({ capture: [0, 0], refund: [0, 0], earlier: [0, 0], reversal: [0, 0], adjustment: [0, 0], unattributed: [0, 0], review: [0, 0], excluded: 0, lastChange: 0 })
const add = (tally: Tally, cents: number) => {
  const total = tally[1] + cents
  if (!Number.isSafeInteger(total)) throw new ValidationError('This period exceeds the safe cents range. Choose a UTC day.')
  tally[0]++; tally[1] = total
}

// Foreign rows contribute only their position. Amounts, owners and refund
// outcomes are projected for this publication alone.
const columns = `m.occurred_at AS at, m.id AS id, r.id AS responseId,
  CASE WHEN r.id IS NOT NULL THEN v.id IS NOT NULL AND r.state='released' AND r.released_at IS NOT NULL
    AND r.source!='imported' AND r.is_test=0 END AS eligible, r.state='quarantined' AND r.source!='imported' AND r.is_test=0 AS review,
  p.livemode AS livemode, CASE WHEN r.id IS NOT NULL THEN m.amount END AS amount,
  p.created_at < ? AS earlier,
  CASE WHEN r.id IS NOT NULL AND m.amount>0 AND m.id NOT GLOB 'capture:*' THEN
    EXISTS (SELECT 1 FROM payment_refund_attempts f WHERE f.response_id=m.response_id AND f.stripe_id IS NOT NULL AND f.status IN ('failed','canceled'))
    OR EXISTS (SELECT 1 FROM payment_other_refunds o WHERE o.response_id=m.response_id AND o.status IN ('failed','canceled')) END AS failedRefund
  FROM payment_movements m INDEXED BY payment_movements_order
  LEFT JOIN responses r ON r.id=m.response_id AND r.workspace_id=? AND r.flow_id=? AND r.revision_id=COALESCE(?,r.revision_id)
  LEFT JOIN flow_revisions v ON v.id=r.revision_id AND v.flow_id=r.flow_id AND v.state='published'
  LEFT JOIN response_payments p ON p.response_id=r.id`

/** Two index seeks from the last consumed position: the rest of its exact
 * timestamp by ID, then strictly later times before the end. */
export function periodSlices(db: D1Database, scope: [string, string, string | null], start: string, end: string, at: string, id: string) {
  return [
    db.prepare(`SELECT ${columns} WHERE m.occurred_at=? AND m.id>? AND m.occurred_at<? ORDER BY m.id LIMIT ?`)
      .bind(start, ...scope, at, id, end, periodBudget + 1),
    db.prepare(`SELECT ${columns} WHERE m.occurred_at>? AND m.occurred_at<? ORDER BY m.occurred_at, m.id LIMIT ?`)
      .bind(start, ...scope, at, end, periodBudget + 1),
  ]
}

function classify(row: Raw): { category: MovementCategory; basis: MovementBasis } {
  const amount = row.amount!, id = row.id, own = (prefix: string) => id === prefix + row.responseId
  if (id.startsWith('capture:') || id.startsWith('refund:')) {
    if (amount > 0 && id.startsWith('capture:' + row.responseId + ':') && /^\d+$/.test(id.slice(('capture:' + row.responseId + ':').length))) return { category: 'capture', basis: 'provider_event' }
    if (amount > 0 && own('capture:')) return { category: 'capture', basis: 'last_change' }
    if (amount < 0 && own('refund:')) return { category: 'refund', basis: 'last_change' }
    return { category: 'adjustment', basis: own('capture:') || own('refund:') ? 'last_change' : 'provider_event' }
  }
  const basis: MovementBasis = id.startsWith('reconcile:') ? 'recorded_at' : 'provider_event'
  if (amount < 0) return { category: 'refund', basis }
  // A positive refund delta is not a sale. Only a recorded failed or canceled
  // refund on the same order makes it a reversal.
  return { category: amount > 0 && row.failedRefund ? 'refund_reversal' : 'adjustment', basis }
}

function summary(selection: PeriodSelection, window: { start: string; end: string }, sums: Sums): PeriodSummary {
  const tally = ([count, cents]: Tally) => ({ count, cents })
  const net = sums.capture[1] + sums.refund[1] + sums.reversal[1] + sums.adjustment[1]
  return {
    status: 'complete', selection, window: { ...window, timezone: 'UTC' }, observedAt: new Date().toISOString(),
    basis: 'recorded_movements', simulated: selection.mode === 'test', currency: 'usd',
    captures: tally(sums.capture),
    refunds: { count: sums.refund[0], cents: -sums.refund[1], orderBeforePeriod: { count: sums.earlier[0], cents: -sums.earlier[1] } },
    refundReversals: tally(sums.reversal), adjustments: tally(sums.adjustment), recordedNetCents: net,
    unattributed: tally(sums.unattributed), underReview: tally(sums.review), excludedMovements: sums.excluded, lastChangeDated: sums.lastChange,
    providerComparison: 'not_checked',
  }
}

/** Read one bounded part of the recorded movements for a publication, mode
 * and UTC window. Totals appear only after the whole window was read at one
 * change generation. `access` must return one row whose `disclose` is 1, in
 * the same snapshot as the page. */
export async function readPeriod(db: D1Database, secret: string, input: {
  workspaceId: string; principal: string; selection: PeriodSelection; continuation?: string; access?: D1Sql; rows?: boolean
}): Promise<PeriodPage & { rows?: PeriodRow[] } | { status: 'acknowledged' }> {
  const { workspaceId, principal, selection } = input
  const window = periodWindow(selection.period)
  if (!window || !['test', 'live'].includes(selection.mode)) throw new ValidationError('Choose a valid UTC day or month and test or live mode.')
  const key = `pencil-payment-period:${secret}`
  const bound = JSON.stringify([selection.flowId, selection.revisionId, selection.period, selection.mode, !!input.rows])
  let cursor: Cursor | undefined
  if (input.continuation) {
    try { cursor = await openCursor<Cursor>(input.continuation, key) } catch { throw new ValidationError(periodRestart) }
    if (cursor.kind !== 'payment-period-v2' || cursor.workspaceId !== workspaceId || cursor.principal !== principal
      || cursor.selection !== bound || !(cursor.expires > Date.now())) throw new ValidationError(periodRestart)
  }
  const scope: [string, string, string | null] = [workspaceId, selection.flowId, selection.revisionId ?? null]
  const days = [window.start.slice(0, 10), window.end.slice(0, 10)]
  const results = await db.batch([
    db.prepare(input.access ? `SELECT disclose FROM (${input.access.sql}) LIMIT 1` : 'SELECT 1 AS disclose').bind(...(input.access?.params ?? [])),
    db.prepare(`SELECT 1 AS published FROM flow_revisions v JOIN flows f ON f.id=v.flow_id
      WHERE f.workspace_id=? AND f.id=? AND v.id=COALESCE(?,v.id) AND v.state='published' LIMIT 1`).bind(...scope),
    // Before the first change there is no clock row: generation 0, no epoch.
    db.prepare(`SELECT COALESCE((SELECT generation FROM payment_period_clock WHERE singleton=1),0) AS generation,
      COALESCE((SELECT epoch FROM payment_period_clock WHERE singleton=1),'') AS epoch,
      EXISTS (SELECT 1 FROM payment_period_changes
      WHERE revision_id IN (SELECT id FROM flow_revisions WHERE flow_id=? AND id=COALESCE(?,id)) AND generation>?
      AND (day='' OR (day>=? AND day<?))) AS changed`)
      .bind(selection.flowId, selection.revisionId ?? null, cursor?.generation ?? Number.MAX_SAFE_INTEGER, ...days),
    ...periodSlices(db, scope, window.start, window.end, cursor?.at ?? window.start, cursor?.id ?? ''),
  ])
  const admission = results[0].results[0] as { disclose: number } | undefined
  if (!admission) throw new ForbiddenError('Recorded payments by period require current authority.')
  if (!admission.disclose) return { status: 'acknowledged' }
  if (!results[1].results.length) throw new NotFoundError('Choose a published revision of a form in this workspace.')
  const clock = results[2].results[0] as { generation: number; epoch: string; changed: number }
  if (cursor && (clock.changed || clock.epoch !== cursor.epoch)) throw new ValidationError(periodRestart)
  // The first seek holds equal timestamps on the first page too, because it
  // starts at the window start with an empty ID.
  const candidates = [...results[3].results as Raw[], ...results[4].results as Raw[]].slice(0, periodBudget + 1)
  const consumed = candidates.slice(0, periodBudget)
  const sums = cursor?.sums ?? empty(), rows: PeriodRow[] = []
  for (const row of consumed) {
    if (!row.responseId) continue
    if (!row.eligible) {
      sums.excluded++
      if (row.review && row.livemode === (selection.mode === 'live' ? 1 : 0)) add(sums.review, row.amount!)
      continue
    }
    const mode = row.livemode === 1 ? 'live' : row.livemode === 0 ? 'test' : undefined
    const amount = row.amount!
    if (!mode || !Number.isSafeInteger(amount)) {
      add(sums.unattributed, Number.isSafeInteger(amount) ? amount : 0)
      if (input.rows) rows.push({ date: row.at.slice(0, 10), mode: 'unknown', currency: 'usd', category: 'unattributed', cents: amount, basis: 'provider_event', orderBeforePeriod: false })
      continue
    }
    if (mode !== selection.mode) continue
    const { category, basis } = classify(row)
    if (basis === 'last_change') sums.lastChange++
    const earlier = category === 'refund' && !!row.earlier
    add(category === 'capture' ? sums.capture : category === 'refund' ? sums.refund : category === 'refund_reversal' ? sums.reversal : sums.adjustment, amount)
    if (earlier) add(sums.earlier, amount)
    if (input.rows) rows.push({ date: row.at.slice(0, 10), mode, currency: 'usd', category, cents: amount, basis, orderBeforePeriod: earlier })
  }
  const extra = input.rows ? { rows } : {}
  if (candidates.length > periodBudget) {
    const last = consumed.at(-1)!
    let epoch = cursor?.epoch ?? clock.epoch
    if (!epoch) {
      // A store with no change yet has no clock, and a restored clock has an
      // empty epoch. Give it a random one before sealing, so no continuation
      // carries an empty epoch that a later restore would reproduce. Only a
      // store already holding a full part of movements gets here.
      const minted = await db.batch([
        db.prepare(`INSERT INTO payment_period_clock(singleton, generation, epoch) VALUES (1, ?, lower(hex(randomblob(16))))
          ON CONFLICT(singleton) DO UPDATE SET epoch=excluded.epoch WHERE payment_period_clock.epoch=''`).bind(clock.generation),
        db.prepare('SELECT epoch FROM payment_period_clock WHERE singleton=1'),
      ])
      epoch = (minted[1].results[0] as { epoch: string }).epoch
    }
    const next = await sealCursor({
      kind: 'payment-period-v2', workspaceId, principal, selection: bound,
      generation: cursor?.generation ?? clock.generation, epoch,
      expires: cursor?.expires ?? Date.now() + lifetimeMs, at: last.at, id: last.id, sums,
    } satisfies Cursor, key)
    return { status: 'partial', selection, window: { ...window, timezone: 'UTC' }, next, ...extra }
  }
  return { ...summary(selection, window, sums), next: null, ...extra }
}
