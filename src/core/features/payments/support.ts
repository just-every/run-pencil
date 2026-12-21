import type { D1Sql } from '../../../base/import-kit/src/d1/types'
import { ForbiddenError } from '../../shared/errors'
import type { PaymentState } from '../../shared/payments'
import { unresolvedEvent } from './checkout-repository'

type Attempt = {
  livemode: number | null
  offerMode: string
  quote: number
  state: PaymentState | null
  endState: 'expired' | 'cancelled' | null
  ended: number
  conflict: number
  bound: number
  replaced: number
  uncertain: number
  total: number | null
  refunded: number | null
  discount: number | null
  tax: number | null
}

const cents = (amount: number | null) => amount !== null && Number.isSafeInteger(amount) && amount >= 0 ? amount : null
const unavailableAttempt = { evidence: 'unavailable' } as const

// Never project a row from the ledger. In particular, after a replacement the
// mutable payment is absent from this join, even for a change to a free path.
export function paymentAttemptQuery(db: D1Database, workspaceId: string, operatorId: string, code: string, delegation?: D1Sql) {
  // Authority and evidence share one snapshot. A denied caller gets no row.
  // A valid caller with no visible match gets one empty row.
  return db.prepare(`WITH admission AS (${delegation ? delegation.sql : 'SELECT 1 AS disclose'})
    SELECT a.livemode, a.quoted_amount AS quote, a.offer_mode AS offerMode,
      a.end_state AS endState, a.ended_at IS NOT NULL AND a.session_id IS NOT NULL AS ended,
      a.conflict_session_id IS NOT NULL OR a.conflict_event_id IS NOT NULL OR
        (p.response_id IS NOT NULL AND (a.session_id IS NOT p.checkout_session_id OR a.livemode!=p.livemode)) AS conflict,
      a.session_id IS NOT NULL AND a.session_id=p.checkout_session_id AND a.livemode=p.livemode AS bound,
      a.replaced_at IS NOT NULL AS replaced,
      p.state, p.total, p.refunded_amount AS refunded, p.discount, p.tax,
      coalesce(p.state,a.end_state) IN ('cancelled','expired') AND ${unresolvedEvent('a.response_id')} AS uncertain
    FROM admission JOIN operators o ON o.id=? AND o.workspace_id=?
    JOIN operator_auth_links l ON l.operator_id=o.id
    JOIN oa_operators n ON n.id=l.auth_id AND n.status='active' AND n.role='owner'
    LEFT JOIN checkout_attempts a INDEXED BY checkout_support_code ON a.support_code=? AND admission.disclose=1
      AND EXISTS (SELECT 1 FROM responses r
        JOIN flows f ON f.id=r.flow_id AND f.workspace_id=r.workspace_id
        JOIN flow_revisions v ON v.id=r.revision_id AND v.flow_id=f.id AND v.state='published'
        WHERE r.id=a.response_id AND r.workspace_id=o.workspace_id AND r.state='released'
          AND r.released_at IS NOT NULL AND r.is_test=0 AND r.source!='imported')
    LEFT JOIN response_payments p ON p.response_id=a.response_id AND p.attempt=a.attempt
    LIMIT 1`).bind(...(delegation?.params ?? []), operatorId, workspaceId, code)
}

export async function readPaymentAttempt(db: D1Database, workspaceId: string, operatorId: string, code: string, delegation?: D1Sql) {
  const row = await paymentAttemptQuery(db, workspaceId, operatorId, code, delegation).first<Attempt>()
  if (!row) throw new ForbiddenError('Payment support requires current owner authority.')
  if (row.livemode == null || ![0, 1].includes(row.livemode)) return unavailableAttempt

  const state = row.state ?? row.endState
  const captured = !!row.bound && (state === 'paid' || state === 'partially_refunded' || state === 'refunded')
  const endedUnpaid = !!row.ended && !!row.endState && state === row.endState && (!!row.bound || !!row.replaced)
  const evidence = row.conflict ? 'conflicting' : row.uncertain || !(captured || endedUnpaid) ? 'unresolved' : 'recorded'
  return {
    evidence, state, environment: row.livemode ? 'live' : 'test',
    mode: ['one_time', 'subscription', 'donation'].includes(row.offerMode) ? row.offerMode : null,
    currency: 'usd', quotedCents: cents(row.quote),
    capturedCents: captured ? cents(row.total) : null, refundedCents: captured ? cents(row.refunded) : null,
    discountCents: captured ? cents(row.discount) : null, taxCents: captured ? cents(row.tax) : null,
    possibleLateSettlement: !!row.uncertain,
    endedUnpaid: evidence === 'recorded' && endedUnpaid, replaced: !!row.replaced,
  }
}
