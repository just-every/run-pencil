import type { D1Sql } from '../../../base/import-kit/src/d1/types'
import { ForbiddenError, NotFoundError, ValidationError } from '../../shared/errors'
import type { PeriodSelection } from '../../shared/payment-period'

export type Delegation = { selection: PeriodSelection; access: D1Sql }
type Movement = { id: string; amount: number; livemode: number | null; intent: string | null }
type Link = { slot: number; ambiguous: number; later: number | null }
const limit = 2000

/** Read only this publication's eligible orders for a delegation. Stripe
 * may know a charge or refund for which the window has NO local movement.
 * Resolve those by indexed intent, without an order-age cutoff. */
export function comparisonStore(db: D1Database, workspace: string, mode: number, window: { start: string; end: string }, delegation?: Delegation) {
  const { start, end } = window
  const { selection, access } = delegation ?? {}
  const scope = selection ? [workspace, selection.flowId, selection.revisionId ?? null] : [workspace]
  const orders = `r.workspace_id=?${selection ? " AND r.flow_id=? AND r.revision_id=COALESCE(?,r.revision_id) AND r.state='released' AND r.released_at IS NOT NULL AND r.source!='imported' AND r.is_test=0" : ''}`
  const guard = db.prepare(`SELECT disclose,
    ${selection ? `EXISTS (SELECT 1 FROM flow_revisions v JOIN flows f ON f.id=v.flow_id
      WHERE f.workspace_id=? AND f.id=? AND v.id=COALESCE(?,v.id) AND v.state='published')` : '1'} AS published,
    (SELECT generation FROM payment_period_clock WHERE singleton=1) AS generation,
    (SELECT epoch FROM payment_period_clock WHERE singleton=1) AS epoch,
    (SELECT sealed FROM integration_connections WHERE kind='payment') AS connection
    FROM (${access?.sql ?? 'SELECT 1 AS disclose'}) LIMIT 1`)
    .bind(...(selection ? scope : []), ...(access?.params ?? []))
  const movements = db.prepare(`SELECT m.id, m.amount, p.livemode, p.payment_intent_id AS intent
    FROM payment_movements m INDEXED BY payment_movements_order
    JOIN responses r ON r.id=m.response_id AND ${orders}
    LEFT JOIN response_payments p ON p.response_id=r.id
    WHERE m.occurred_at>=? AND m.occurred_at<? ${selection ? 'AND p.livemode=?' : ''}
    ORDER BY m.occurred_at, m.id LIMIT ?`)
    .bind(...scope, start, end, ...(selection ? [mode] : []), limit + 1)
  let initial: string | undefined
  function admit(row: Record<string, unknown> | undefined) {
    if (!row) throw new ForbiddenError('Comparison requires current authority.')
    if (!row.disclose) return false
    if (!row.published) throw new NotFoundError('Choose a published revision of a form in this workspace.')
    initial ??= JSON.stringify(row)
    if (initial !== JSON.stringify(row)) throw new ValidationError('Comparison interrupted. Start a new comparison.')
    return true
  }
  return {
    async check() {
      if (!admit(await guard.first() ?? undefined)) throw new ForbiddenError('Comparison requires current authority.')
    },
    async movements() {
      const [permission, local] = await db.batch<Record<string, unknown>>([guard, movements])
      if (!admit(permission.results[0])) return
      if (local.results.length > limit) throw new ValidationError('Too many movements to compare.' +
        (Date.parse(end) - Date.parse(start) > 86400000 ? ' Choose a UTC day.' : ' Review the records separately.'))
      return local.results as Movement[]
    },
    async links(intents: string[], local: Movement[]) {
      // Intent changes alone need not advance the movement clock. Verify
      // the projection again in the same snapshot that resolves the links.
      const reads = [guard, movements]
      const tomorrow = new Date(Date.parse(end) + 86400000).toISOString()
      for (let i = 0; i < intents.length; i += 128) {
        reads.push(db.prepare(`SELECT k.key AS slot,
          EXISTS (SELECT 1 FROM response_payments WHERE payment_intent_id=k.value LIMIT 1 OFFSET 1) AS ambiguous,
          (SELECT sum(m.amount) FROM payment_movements m WHERE m.response_id=p.response_id
            AND m.id GLOB 'capture:*' AND m.occurred_at>=? AND m.occurred_at<?) AS later
          FROM json_each(?) k JOIN response_payments p ON p.payment_intent_id=k.value
          JOIN responses r ON r.id=p.response_id AND ${orders} WHERE p.livemode=? GROUP BY k.key`)
          .bind(end, tomorrow, JSON.stringify(intents.slice(i, i + 128)), ...scope, mode))
      }
      const [permission, current, ...results] = await db.batch<Record<string, unknown>>(reads)
      if (!admit(permission.results[0])) throw new ForbiddenError('Comparison requires current authority.')
      if (JSON.stringify(local) !== JSON.stringify(current.results)) throw new ValidationError('Comparison interrupted. Start a new comparison.')
      const links = new Map<string, Link>()
      results.forEach((result, i) => {
        for (const row of result.results as Link[]) links.set(intents[128 * i + row.slot], row)
      })
      return links
    },
  }
}
