import type { D1Sql } from '../../../base/import-kit/src/d1/types'
import { ForbiddenError } from '../../shared/errors'
import type { PaymentState } from '../../shared/payments'
import { limitedSql, placelessSql } from './admission/places'
import { unconfirmedSql } from './admission/responses'
import { settled } from './checkout'
import type { PaymentRow } from './repository'
import type { CheckoutSession } from './stripe'

/** What Stripe said when it was asked about a page that is over: paid, a bank payment on its way, or done with nothing to pay. */
export type StripeAnswer = 'paid' | 'bank' | 'free'
export const answerOf = (session: CheckoutSession | undefined): StripeAnswer | null => session?.status !== 'complete' ? null
  : session.payment_status === 'paid' ? 'paid' : session.payment_status === 'no_payment_required' ? 'free' : 'bank'

type Row = {
  order: string; flowId: string; form: string; placedAt: string; state: PaymentState; attempt: number; livemode: number
  amount: number; refunded: number; pending: number; payableUntil: string | null; answer: StripeAnswer | null; askedAt: string | null
  offeredAt: string | null; conflict: number; paidWithoutPlace: number
}
export type OpenPlace = ReturnType<typeof present>
export const openPlaceLimit = 100

function present(row: Row) {
  const paid = !!row.paidWithoutPlace
  return {
    order: row.order, flowId: row.flowId, form: row.form, placedAt: row.placedAt,
    question: paid ? 'paid_without_place' as const : 'unconfirmed' as const,
    place: paid ? 'none' as const : row.offeredAt ? 'offered_again' as const : 'held' as const,
    stripe: paid ? 'recorded' as const : row.conflict ? 'conflicting' as const : row.answer ?? (row.state === 'processing' ? 'bank' as const : 'no_answer' as const),
    askedAt: row.askedAt, offeredAgainAt: row.offeredAt, payableUntil: paid ? null : row.payableUntil, attempt: row.attempt,
    environment: row.livemode ? 'live' as const : 'test' as const, currency: 'usd' as const, amountCents: row.amount, refundedCents: row.refunded,
    // An order paid without a place carries the revision that a refund asks for.
    revision: [row.attempt, row.state, row.refunded, row.pending, ...(paid ? [] : [row.answer ?? '', row.offeredAt ? 1 : 0])].join(':'),
  }
}

/** Every order whose place somebody has to decide about, the oldest first. No answer, address or Stripe reference. */
export async function readOpenPlaces(db: D1Database, workspaceId: string, order?: string, agent?: { operatorId: string; delegation: D1Sql }) {
  const found = `SELECT r.id AS "order", f.id AS flowId, f.title AS form, r.completed_at AS placedAt, p.state, p.attempt, p.livemode,
      coalesce(p.total,p.provider_amount,p.amount) AS amount, p.refunded_amount AS refunded, p.refund_requested AS pending, p.checkout_expires_at AS payableUntil,
      page.answer, page.asked_at AS askedAt, page.offered_at AS offeredAt, p.state IN ('paid','partially_refunded') AS paidWithoutPlace,
      EXISTS (SELECT 1 FROM checkout_attempts c WHERE c.response_id=r.id AND c.conflict_session_id IS NOT NULL) AS conflict
    FROM responses r JOIN flows f ON f.id=r.flow_id JOIN response_payments p ON p.response_id=r.id
    LEFT JOIN checkout_attempts page ON page.response_id=p.response_id AND page.attempt=p.attempt
    WHERE r.workspace_id=? AND r.is_test=0 AND (? IS NULL OR r.id=?) AND ((p.state IN ('pending','failed','processing') AND ${unconfirmedSql('r.id')} AND ${limitedSql('r')})
      OR (p.state IN ('paid','partially_refunded') AND r.id IN (${placelessSql('v.flow_id IN (SELECT id FROM flows WHERE workspace_id=?)')})))
    ORDER BY r.completed_at, r.id LIMIT ${openPlaceLimit + 1}`
  const params = [workspaceId, order ?? null, order ?? null, workspaceId]
  const rows = agent
    ? (await db.prepare(`WITH admission AS (${agent.delegation.sql}) SELECT admission.disclose, found.* FROM admission JOIN operators o ON o.id=? AND o.workspace_id=?
        JOIN operator_auth_links l ON l.operator_id=o.id JOIN oa_operators n ON n.id=l.auth_id AND n.status='active' AND n.role='owner'
        LEFT JOIN (${found}) found ON 1`).bind(...(agent.delegation.params ?? []), agent.operatorId, workspaceId, ...params).all<Row & { disclose: number }>()).results
    : (await db.prepare(found).bind(...params).all<Row>()).results
  if (agent && !rows.length) throw new ForbiddenError('Open places require current owner authority.')
  const places = rows.filter(row => row.order !== null).map(present)
  return { disclose: !agent || !!(rows[0] as Row & { disclose: number }).disclose, places: places.slice(0, openPlaceLimit), more: places.length > openPlaceLimit }
}

const same = 'response_id=? AND attempt=? AND session_id IS ?'
const identity = (payment: PaymentRow) => [payment.responseId, payment.attempt, payment.checkoutSessionId]

/** Keeps when Stripe was asked, and what it said. No answer never replaces an earlier one: a completed page stays completed. */
export function recordAnswer(db: D1Database, payment: PaymentRow, answer: StripeAnswer | null) {
  return db.prepare(`UPDATE checkout_attempts SET asked_at=?, answer=coalesce(?,answer) WHERE ${same} AND ended_at IS NULL`)
    .bind(new Date().toISOString(), answer, ...identity(payment)).run()
}

/** The owner's decision to give up the hold. It says nothing about the payment, which stays as it is. Whatever Stripe
 * reports first wins: nothing is offered once the order is paid or its page is known to be over. A page that Stripe calls
 * paid is only offered when all of the money went back. */
export async function offerAgain(db: D1Database, payment: PaymentRow, operatorId: string, refunded: boolean, guard?: D1Sql) {
  const now = new Date().toISOString()
  const [offered] = await db.batch([
    db.prepare(`UPDATE checkout_attempts SET offered_at=?, offered_by_owner=1 WHERE ${same} AND ended_at IS NULL AND offered_at IS NULL ${refunded ? '' : "AND answer IS NOT 'paid'"}
      AND EXISTS (SELECT 1 FROM response_payments p WHERE p.response_id=checkout_attempts.response_id AND p.attempt=checkout_attempts.attempt AND p.state IN ('pending','failed','processing'))
      ${guard ? `AND EXISTS (${guard.sql})` : ''} RETURNING response_id`).bind(now, ...identity(payment), ...(guard?.params ?? [])),
    db.prepare(`INSERT INTO audit_entries(id,workspace_id,kind,actor_operator_id,subject_type,subject_id,details_json,created_at)
      SELECT ?,workspace_id,'response.place-offered-again',?,'response',id,'{}',? FROM responses WHERE id=? AND changes()=1`)
      .bind(crypto.randomUUID(), operatorId, now, payment.responseId),
  ])
  return offered.results.length === 1
}

export const undecided = (payment: PaymentRow) => !settled(payment) || payment.state === 'processing'
