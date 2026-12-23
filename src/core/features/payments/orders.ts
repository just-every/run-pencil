import type { D1Sql } from '../../../base/import-kit/src/d1/types'
import { ForbiddenError } from '../../shared/errors'
import type { PaymentLine, PaymentState } from '../../shared/payments'
import { unresolvedEvent } from './checkout-repository'

/** How a person writing in is tied to an order: the address they gave, their own code, or the order itself.
 * One page of sign-ups names its own orders, at most `orderLimit`. */
export type OrderSelection = { email: string } | { supportCode: string } | { order: string } | { orders: string[] }
type OrderRow = {
  order: string; flowId: string; title: string; placedAt: string; paidAt: string | null; refundedAt: string | null
  state: PaymentState; livemode: number; mode: string; lines: string; attempt: number
  quoted: number; captured: number | null; refunded: number; pending: number; intent: number
  conflict: number; ended: number; uncertain: number; matches: string
}
export type Order = ReturnType<typeof present>
export const orderLimit = 20

// Addresses match exactly, never by name, amount, date or part of an address.
const match = (selection: OrderSelection): { sql: string; params: string[] } => 'email' in selection
  ? { sql: `SELECT r.id, s.prompt AS question FROM (SELECT DISTINCT stable_id FROM flow_steps WHERE question_type='email') asked
      CROSS JOIN response_answers a ON a.step_id=asked.stable_id CROSS JOIN responses r ON r.id=a.response_id
      JOIN flow_steps s ON s.revision_id=r.revision_id AND s.stable_id=a.step_id AND s.question_type='email'
      WHERE lower(trim(json_extract(a.value_json,'$')))=?
    UNION ALL SELECT r.id, NULL FROM invitation_participants i JOIN responses r ON r.participant_id=i.id
      WHERE lower(trim(i.email_snapshot))=?`, params: Array<string>(2).fill(selection.email.trim().toLowerCase()) }
  : 'supportCode' in selection
    ? { sql: `SELECT a.response_id AS id, NULL AS question FROM checkout_attempts a
        JOIN response_payments p ON p.response_id=a.response_id AND p.attempt=a.attempt WHERE a.support_code=?`, params: [selection.supportCode] }
    : { sql: 'SELECT value AS id, NULL AS question FROM json_each(?)', params: [JSON.stringify('orders' in selection ? selection.orders : [selection.order])] }

function present(row: OrderRow) {
  const paid = row.state === 'paid' || row.state === 'partially_refunded' || row.state === 'refunded'
  const evidence = row.conflict ? 'conflicting' as const : row.uncertain || !(paid || row.ended) ? 'unresolved' as const : 'recorded' as const
  const open = evidence === 'recorded' && !!row.intent && !row.pending && row.state !== 'refunded'
  return {
    order: row.order, flowId: row.flowId, form: row.title, matchedQuestions: (JSON.parse(row.matches) as (string | null)[]).filter(item => item !== null),
    items: (JSON.parse(row.lines) as PaymentLine[]).map(({ name, quantity, unitAmount }) => ({ name, quantity, unitCents: unitAmount })),
    placedAt: row.placedAt, paidAt: row.paidAt, lastRefundAt: row.refundedAt,
    evidence, state: row.state, environment: row.livemode ? 'live' as const : 'test' as const, mode: row.mode, currency: 'usd' as const,
    quotedCents: row.quoted, capturedCents: paid ? row.captured : null, refundedCents: paid ? row.refunded : null,
    pendingRefundCents: row.pending, refundableCents: paid && open && row.captured !== null ? row.captured - row.refunded : 0,
    revision: [row.attempt, row.state, row.refunded, row.pending].join(':'),
  }
}

/** One owner's view of the orders behind a selection, newest first. Authority and
 * evidence share one snapshot: a denied caller gets no row, an allowed caller
 * with no match gets one empty row. Tests, imports and unreleased answers stay out. */
export async function readOrders(db: D1Database, workspaceId: string, operatorId: string, selection: OrderSelection, delegation?: D1Sql) {
  const chosen = match(selection)
  const rows = (await db.prepare(`WITH admission AS (${delegation ? delegation.sql : 'SELECT 1 AS disclose'}),
    matched AS (SELECT id, json_group_array(DISTINCT question) AS matches FROM (${chosen.sql}) GROUP BY id)
    SELECT admission.disclose, found.* FROM admission JOIN operators o ON o.id=? AND o.workspace_id=?
    JOIN operator_auth_links l ON l.operator_id=o.id
    JOIN oa_operators n ON n.id=l.auth_id AND n.status='active' AND n.role='owner'
    LEFT JOIN (SELECT r.id AS "order", r.workspace_id, f.id AS flowId, f.title, p.created_at AS placedAt,
        (SELECT min(occurred_at) FROM payment_movements WHERE response_id=r.id AND amount>0) AS paidAt,
        (SELECT max(occurred_at) FROM payment_movements WHERE response_id=r.id AND amount<0) AS refundedAt,
        p.state, p.livemode, coalesce(json_extract(p.checkout_settings_json,'$.mode'),'one_time') AS mode, p.lines_json AS lines, p.attempt,
        p.amount AS quoted, coalesce(p.total,p.provider_amount) AS captured, p.refunded_amount AS refunded,
        p.refund_requested AS pending, p.payment_intent_id IS NOT NULL AS intent,
        EXISTS(SELECT 1 FROM checkout_attempts c WHERE c.response_id=r.id AND (c.conflict_session_id IS NOT NULL OR c.conflict_event_id IS NOT NULL
          OR c.attempt=p.attempt AND (c.session_id IS NOT p.checkout_session_id OR c.livemode!=p.livemode))) AS conflict,
        EXISTS(SELECT 1 FROM checkout_attempts c WHERE c.response_id=r.id AND c.attempt=p.attempt AND c.ended_at IS NOT NULL AND c.end_state=p.state) AS ended,
        p.state IN ('cancelled','expired') AND ${unresolvedEvent('r.id')} AS uncertain, matched.matches
      FROM matched CROSS JOIN responses r ON r.id=matched.id JOIN flows f ON f.id=r.flow_id AND f.workspace_id=r.workspace_id
      JOIN response_payments p ON p.response_id=r.id
      WHERE r.workspace_id=? AND r.state='released' AND r.released_at IS NOT NULL AND r.is_test=0 AND r.source!='imported'
      ORDER BY p.created_at DESC, r.id DESC LIMIT ${orderLimit + 1}) found ON 1`)
    .bind(...(delegation?.params ?? []), ...chosen.params, operatorId, workspaceId, workspaceId)
    .all<OrderRow & { disclose: number }>()).results
  if (!rows.length) throw new ForbiddenError('Orders require current owner authority.')
  const orders = rows.filter(row => row.order !== null).map(present)
  return { disclose: !!rows[0].disclose, orders: orders.slice(0, orderLimit), more: orders.length > orderLimit }
}

/** Addresses behind one released response, to act on its writer's request or show an approver. Never part of a read. */
export async function responseEmails(db: D1Database, workspaceId: string, responseId: string) {
  return (await db.prepare(`SELECT DISTINCT lower(trim(json_extract(a.value_json,'$'))) AS email FROM responses r
    JOIN response_answers a ON a.response_id=r.id
    JOIN flow_steps s ON s.revision_id=r.revision_id AND s.stable_id=a.step_id AND s.question_type='email'
    WHERE r.id=?1 AND r.workspace_id=?2 AND r.state='released' AND r.is_test=0 AND r.source!='imported' AND json_type(a.value_json)='text'
    UNION SELECT lower(trim(i.email_snapshot)) FROM responses r JOIN invitation_participants i ON i.id=r.participant_id
    WHERE r.id=?1 AND r.workspace_id=?2 AND r.state='released' AND r.is_test=0 AND r.source!='imported' AND i.email_snapshot IS NOT NULL`)
    .bind(responseId, workspaceId).all<{ email: string }>()).results.map(row => row.email)
}
