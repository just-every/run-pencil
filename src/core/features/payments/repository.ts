import type { D1Sql } from '../../../base/import-kit/src/d1/types'
import { readPaymentAttempt } from './support'
import { responseEmails, readOrders, type OrderSelection } from './orders'
import { CheckoutRepository, unresolvedEvent } from './checkout-repository'
import { RefundRepository } from './refund-repository'
import { openScoreFollowUp } from '../submissions'
import { holdMinutes, type CheckoutOptions, type PaymentLine, type PaymentState } from '../../shared/payments'
import { heldResponseSql, openCheckoutSql } from './admission/responses'
import { alertPaidWithoutPlace, alertUnconfirmedPlaces, closeFullForm, flowById, flowOfResponse, limitedSql, placelessSql, placesGoneSql, placesSql, takenPlacesSql } from './admission/places'
import { readPeriod } from './period'
import { comparePeriod } from './comparison'
import { statusOf } from './refund-reconcile'
import type { StripeRefund } from './stripe'
import { offerAgain, readOpenPlaces, recordAnswer, type StripeAnswer } from './unconfirmed'

/** Who asked Stripe, what still has to allow it at the moment of the write, and every refund that Stripe listed. */
export type ReadBy = { operatorId: string; guard?: D1Sql; refunds: StripeRefund[] }
export type PaymentRow = {
  supportCode: string | null; unresolved: number
  boundSession: string | null; previousSession: string | null; endingAt: string | null; endedAt: string | null; operationHash: string | null
  returnTokenHash: string | null; conflict: string | null
  refundedAmount: number; refundRequested: number; methodType: string | null; methodLast4: string | null; subscriptionId: string | null; subscriptionStatus: string | null; subscriptionEventAt: number; responseId: string; stepId: string; completionStepId: string; livemode: number; state: PaymentState; attempt: number; amount: number; linesJson: string; checkoutSettingsJson: string; discount: number | null; tax: number | null; total: number | null; checkoutSessionId: string | null; checkoutUrl: string | null; checkoutExpiresAt: string | null; paymentIntentId: string | null; providerAmount: number | null; stateChangedAt: string }
export type PaymentAttempt = { stepId: string; completionStepId: string; livemode: boolean; attempt: number; amount: number; lines: PaymentLine[]; checkout?: CheckoutOptions; returnTokenHash: string }
const table = `response_payments p LEFT JOIN checkout_attempts a ON a.response_id=p.response_id AND a.attempt=p.attempt`
const columns = `(SELECT session_id FROM checkout_attempts previous
    WHERE previous.response_id=p.response_id AND previous.attempt=p.attempt-1 AND previous.ended_at IS NOT NULL) AS previousSession,
  CASE WHEN a.livemode=p.livemode AND a.session_id IS p.checkout_session_id THEN a.support_code END AS supportCode,
  p.state IN ('expired','cancelled') AND ${unresolvedEvent('p.response_id')} AS unresolved,
  a.session_id AS boundSession, a.ending_at AS endingAt, a.ended_at AS endedAt, a.operation_hash AS operationHash,
  p.return_token_hash AS returnTokenHash, (SELECT COALESCE(conflict_event_id,conflict_session_id) FROM checkout_attempts
    WHERE response_id=p.response_id AND conflict_session_id IS NOT NULL ORDER BY attempt LIMIT 1) AS conflict,
  p.refunded_amount AS refundedAmount, p.refund_requested AS refundRequested, p.method_type AS methodType, p.method_last4 AS methodLast4, p.subscription_id AS subscriptionId, p.subscription_status AS subscriptionStatus, p.subscription_event_at AS subscriptionEventAt, p.response_id AS responseId, p.step_id AS stepId, p.completion_step_id AS completionStepId, p.livemode, p.state, p.attempt, p.amount, p.lines_json AS linesJson,
  p.checkout_settings_json AS checkoutSettingsJson, p.discount, p.tax, p.total, p.checkout_session_id AS checkoutSessionId, p.checkout_url AS checkoutUrl, p.checkout_expires_at AS checkoutExpiresAt, p.payment_intent_id AS paymentIntentId, p.provider_amount AS providerAmount, p.state_changed_at AS stateChangedAt`
export type EventMatch = { kind: 'session'; sessionId: string } | { kind: 'intent'; intentId: string } | { kind: 'attempt'; responseId: string; attempt: number }

/** The pending payment commits with its response (RESP-007), right after the guarded response insert. */
export function paymentInsertStatement(binding: D1Database, responseId: string, payment: PaymentAttempt, now: string) {
  return binding.prepare(`INSERT INTO response_payments (response_id, step_id, completion_step_id, provider, livemode, state, attempt, amount, currency, lines_json, checkout_settings_json, return_token_hash, state_changed_at, created_at, updated_at)
    SELECT ?, ?, ?, 'stripe', ?, 'pending', ?, ?, 'usd', ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM responses WHERE id = ?)`)
    .bind(responseId, payment.stepId, payment.completionStepId, payment.livemode ? 1 : 0, payment.attempt, payment.amount, JSON.stringify(payment.lines), JSON.stringify(payment.checkout ?? {}), payment.returnTokenHash, now, now, now, responseId)
}

export class PaymentRepository {
  readonly refunds: RefundRepository
  readonly checkout: CheckoutRepository
  constructor(private readonly db: D1Database) {
    this.refunds = new RefundRepository(db)
    this.checkout = new CheckoutRepository(db)
  }

  support(workspaceId: string, operatorId: string, code: string, delegation?: D1Sql) {
    return readPaymentAttempt(this.db, workspaceId, operatorId, code, delegation)
  }

  orders(workspaceId: string, operatorId: string, selection: OrderSelection, delegation?: D1Sql) {
    return readOrders(this.db, workspaceId, operatorId, selection, delegation)
  }

  responseEmails(workspaceId: string, responseId: string) { return responseEmails(this.db, workspaceId, responseId) }

  forResponse(responseId: string) {
    return this.db.prepare(`SELECT ${columns} FROM ${table} WHERE p.response_id = ?`).bind(responseId).first<PaymentRow>()
  }

  /** Unpaid checkouts still open on any publication of a form, or of every form, that nobody may pay on now. The form has
   * no place left. Or, outside the event of one order: the page had its time, or more people are paying than places are
   * left, and whoever came last gives way. That happens when the owner sets a lower limit, and to checkouts from before
   * they held a place. Few enough for the provider calls of one request: the oldest first, and after them the ones whose
   * end is not confirmed yet. Stripe is asked about those each minute for a quarter of an hour, then every ten minutes,
   * whoever was asked about longest ago first, also after the owner offered the place again. Not once it said paid. */
  async overtaken(form?: { responseId: string } | { flowId: string }) {
    const flow = form && ('flowId' in form ? flowById(form.flowId) : flowOfResponse(form.responseId))
    const now = Date.now(), at = (minutes: number) => new Date(now - minutes * 60_000).toISOString()
    const all = !form || 'flowId' in form
    return (await this.db.prepare(`${all ? `WITH queue AS (SELECT r.id, r.flow_id, row_number() OVER (PARTITION BY r.flow_id ORDER BY h.state='processing' DESC, r.state='quarantined' DESC, b.started_at, r.id) AS turn
        FROM responses r JOIN response_payments h ON h.response_id=r.id LEFT JOIN checkout_attempts b ON b.response_id=r.id AND b.attempt=h.attempt
        WHERE ${flow ? `r.flow_id=${flow.sql} AND ` : ''}${limitedSql('r')} AND ${heldResponseSql('r')}),
      free AS (SELECT v.flow_id, ${placesSql('v')} - ${takenPlacesSql('v.flow_id')} AS places FROM flow_revisions v
        WHERE v.is_current=1 AND v.state='published' AND v.flow_id IN (SELECT flow_id FROM queue))` : ''}
      SELECT ${columns} FROM ${table} JOIN responses r ON r.id=p.response_id
      WHERE ${flow ? `r.revision_id IN (SELECT id FROM flow_revisions WHERE flow_id=${flow.sql}) AND ` : ''}r.is_test=0
        AND p.state IN ('pending','failed') AND p.checkout_session_id IS NOT NULL AND ((${placesGoneSql('r.flow_id')} AND p.checkout_expires_at>?)
          ${all ? `OR ((${openCheckoutSql('r.id')} OR (a.offered_by_owner=1 AND a.ended_at IS NULL AND p.payment_intent_id IS NULL)) AND a.answer IS NOT 'paid' AND (a.ending_at IS NULL OR a.ending_at>? OR ?=1) AND ${limitedSql('r')}
            AND (a.started_at<=? OR EXISTS (SELECT 1 FROM queue JOIN free ON free.flow_id=queue.flow_id WHERE queue.id=r.id AND queue.turn>max(free.places,0))))` : ''})
      ORDER BY a.ending_at IS NOT NULL, a.asked_at, p.created_at LIMIT 20`)
      .bind(...all ? flow?.params ?? [] : [], ...flow?.params ?? [], at(0), ...all ? [at(15), Math.floor(now / 60_000) % 10 === 0 ? 1 : 0, at(holdMinutes)] : []).all<PaymentRow>()).results
  }

  /** PAY-001: when Stripe must close this page, as a Unix time, and whether it must. It must where places are limited, on
   * the form or on the link: the page and the place it holds end together. */
  async pageEnd(payment: PaymentRow) {
    const row = await this.db.prepare(`SELECT a.started_at AS startedAt, r.flow_id AS flowId, ${limitedSql('r')} AS limited FROM checkout_attempts a JOIN responses r ON r.id=a.response_id
      WHERE a.response_id=? AND a.attempt=?`).bind(payment.responseId, payment.attempt).first<{ startedAt: string; flowId: string; limited: number }>()
    return row ? { flowId: row.flowId, expiresAt: Math.floor(Date.parse(row.startedAt) / 1000) + holdMinutes * 60, limited: !!row.limited } : undefined
  }

  /** RESP-009: paid orders beyond the places of their form. Nobody chose this, and only the owner can settle it. */
  async withoutPlace(workspaceId: string) {
    return (await this.db.prepare(placelessSql('v.flow_id IN (SELECT id FROM flows WHERE workspace_id=?)')).bind(workspaceId).all<{ id: string }>()).results.map(row => row.id)
  }

  /** Whether this paid order is one of them. */
  async placeless(responseId: string) {
    return !!await this.db.prepare(`SELECT 1 FROM (${placelessSql('v.flow_id=(SELECT flow_id FROM responses WHERE id=?)')}) WHERE id=?`).bind(responseId, responseId).first()
  }

  /** The orders whose place somebody has to decide about. */
  openPlaces(workspaceId: string, order?: string, agent?: Parameters<typeof readOpenPlaces>[3]) { return readOpenPlaces(this.db, workspaceId, order, agent) }
  recordAnswer(payment: PaymentRow, answer: StripeAnswer | null) { return recordAnswer(this.db, payment, answer) }
  offerAgain(...input: [payment: PaymentRow, operatorId: string, refunded: boolean, guard?: D1Sql]) { return offerAgain(this.db, ...input) }
  alertUnconfirmed(now: string) { return alertUnconfirmedPlaces(this.db, now).run() }

  /** Checkouts somebody could still pay on, for the responses or the contact an erasure is about to remove. */
  async payable(workspaceId: string, erased: { responseIds: string[] } | { contactId: string }) {
    const [chosen, value] = 'contactId' in erased
      ? ['r.participant_id IN (SELECT id FROM invitation_participants WHERE contact_id=?)', erased.contactId]
      : ['r.id IN (SELECT value FROM json_each(?))', JSON.stringify(erased.responseIds)]
    return (await this.db.prepare(`SELECT p.checkout_session_id AS session, p.livemode FROM response_payments p JOIN responses r ON r.id=p.response_id
      WHERE r.workspace_id=? AND ${chosen} AND p.state IN ('pending','failed') AND p.checkout_session_id IS NOT NULL AND p.checkout_expires_at>?`)
      .bind(workspaceId, value, new Date().toISOString()).all<{ session: string; livemode: number }>()).results
  }

  async ledger(workspaceId: string, state?: string) {
    return (await this.db.prepare(`SELECT ${columns}, r.flow_id AS flowId, f.title AS flowTitle, r.completed_at AS submittedAt FROM ${table} JOIN responses r ON r.id=p.response_id JOIN flows f ON f.id=r.flow_id WHERE r.workspace_id=? ${state ? 'AND p.state=?' : ''} ORDER BY p.created_at DESC LIMIT 1001`).bind(...(state ? [workspaceId,state] : [workspaceId])).all<PaymentRow & { flowId: string; flowTitle: string; submittedAt: string }>()).results
  }

  period(secret: string, input: Parameters<typeof readPeriod>[2]) {
    return readPeriod(this.db, secret, input)
  }

  compare(workspaceId: string, period: string, livemode: boolean, connect: Parameters<typeof comparePeriod>[4], delegation?: Parameters<typeof comparePeriod>[5]) {
    return comparePeriod(this.db, workspaceId, period, livemode, connect, delegation)
  }

  async inWorkspace(workspaceId: string, responseId: string) {
    return this.db.prepare(`SELECT ${columns} FROM ${table} JOIN responses r ON r.id=p.response_id WHERE p.response_id=? AND r.workspace_id=?`).bind(responseId,workspaceId).first<PaymentRow>()
  }

  async recordMethod(responseId:string,type:string,last4:string|null) {
    await this.db.prepare('UPDATE response_payments SET method_type=?,method_last4=? WHERE response_id=?').bind(type,last4,responseId).run()
  }

  async subscriptionEvent(event:{id:string;type:string;created:number},payment:PaymentRow,id:string,status:string,now:string) {
    const results=await this.db.batch([
      this.db.prepare(`INSERT OR IGNORE INTO payment_events(id,type,response_id,outcome,created_at,received_at) VALUES (?,?,?,'applied',?,?) RETURNING id`).bind(event.id,event.type,payment.responseId,new Date(event.created*1000).toISOString(),now),
      this.db.prepare(`UPDATE response_payments SET subscription_id=?,subscription_status=?,subscription_event_at=?,updated_at=? WHERE response_id=? AND attempt=? AND (subscription_id IS NULL OR subscription_id=?) AND subscription_event_at<=? AND (subscription_status IS NULL OR subscription_status!='canceled' OR ?='canceled') AND EXISTS(SELECT 1 FROM payment_events WHERE id=? AND received_at=?)`).bind(id,status,event.created,now,payment.responseId,payment.attempt,id,event.created,status,event.id,now)
    ])
    return results[0].results.length?'applied':'duplicate'
  }

  byReturnToken(hash: string) {
    return this.db.prepare(`SELECT ${columns}, f.slug FROM ${table} JOIN responses r ON r.id = p.response_id JOIN flows f ON f.id = r.flow_id WHERE p.return_token_hash = ?`).bind(hash).first<PaymentRow & { slug: string }>()
  }

  match(match: EventMatch) {
    const where = match.kind === 'session' ? 'p.checkout_session_id = ?' : match.kind === 'intent' ? 'p.payment_intent_id = ?' : 'p.response_id = ? AND p.attempt = ?'
    const values = match.kind === 'session' ? [match.sessionId] : match.kind === 'intent' ? [match.intentId] : [match.responseId, match.attempt]
    return this.db.prepare(`SELECT ${columns} FROM ${table} WHERE ${where}`).bind(...values).first<PaymentRow>()
  }

  /** Records a Stripe event once by ID and applies its transition in the same transaction. A paid response
   * then completes its invitation (RESP-008) and can close a reached target (RESP-009). With `read` the evidence is what
   * Stripe answered when a person asked: it counts only while their authority holds, names them, and brings its refunds. */
  async applyEvent(event: { id: string; type: string; created: number }, payment: PaymentRow, transition: { to: PaymentState; from: PaymentState[]; paymentIntentId?: string | null; providerAmount?: number | null; discount?: number; tax?: number; total?: number }, now: string, sessionId?: string, read?: ReadBy) {
    const from = transition.from.map(() => '?').join(',')
    const created = new Date(event.created * 1000).toISOString()
    const applies = `response_id = ? AND attempt = ? AND state IN (${from})
      AND (checkout_session_id IS NULL OR checkout_session_id=? OR ? IS NULL)`
    const match = [payment.responseId, payment.attempt, ...transition.from, sessionId ?? null, sessionId ?? null]
    const applied = `EXISTS (SELECT 1 FROM payment_events WHERE id = ? AND outcome = 'applied' AND received_at = ?)`
    const paid = `EXISTS (SELECT 1 FROM response_payments WHERE response_id = ? AND state IN ('paid','partially_refunded')) AND ${applied}`
    // An old Worker could consume a valid late capture as unchanged. Only a
    // newly verified delivery of that very event can promote it, once, while
    // this exact cancelled session still owns the current payment.
    const late = transition.to === 'paid' && sessionId && payment.state === 'cancelled'
      && payment.boundSession === sessionId && payment.checkoutSessionId === sessionId
    const replay = late ? `ON CONFLICT(id) DO UPDATE SET outcome='applied',received_at=excluded.received_at
        WHERE payment_events.outcome='unchanged' AND excluded.outcome='applied'
          AND payment_events.response_id=excluded.response_id AND payment_events.type=excluded.type
          AND payment_events.created_at=excluded.created_at AND EXISTS (
            SELECT 1 FROM response_payments p JOIN checkout_attempts a
              ON a.response_id=p.response_id AND a.attempt=p.attempt
            WHERE p.response_id=excluded.response_id AND p.state='cancelled'
              AND p.checkout_session_id=a.session_id AND a.session_id=? AND a.livemode=p.livemode)`
      : 'ON CONFLICT(id) DO NOTHING'
    const results = await this.db.batch([
      this.db.prepare(`INSERT INTO payment_events (id, type, response_id, outcome, created_at, received_at)
        SELECT ?, ?, ?, CASE WHEN EXISTS (SELECT 1 FROM response_payments WHERE ${applies}) THEN 'applied' ELSE 'unchanged' END, ?, ?
        WHERE ${read?.guard ? `EXISTS (${read.guard.sql})` : 'true'} ${replay} RETURNING outcome`).bind(event.id, event.type, payment.responseId, ...match, created, now, ...(read?.guard?.params ?? []), ...(late ? [sessionId] : [])),
      this.db.prepare(`UPDATE response_payments SET state = ?, checkout_session_id=COALESCE(checkout_session_id,?), payment_intent_id = COALESCE(?, payment_intent_id), provider_amount = COALESCE(?, provider_amount), discount = COALESCE(?, discount), tax = COALESCE(?, tax), total = COALESCE(?, total), state_changed_at = ?, updated_at = ?
        WHERE changes()=1 AND ${applies} AND ${applied}`).bind(transition.to, sessionId ?? null, transition.paymentIntentId ?? null, transition.providerAmount ?? null, transition.discount ?? null, transition.tax ?? null, transition.total ?? null, now, now, ...match, event.id, now),
      ...(transition.to === 'expired' ? [
        this.db.prepare(`UPDATE checkout_attempts SET ended_at=? WHERE response_id=? AND attempt=?
          AND session_id=? AND changes()=1`).bind(now, payment.responseId, payment.attempt, sessionId!),
      ] : []),
      ...(transition.to === 'paid' ? [
        openScoreFollowUp(this.db, payment.responseId, now, 'changes()=1'),
        this.db.prepare(`INSERT OR IGNORE INTO payment_movements(id,response_id,amount,occurred_at) SELECT ?,response_id,COALESCE(total,provider_amount,amount),? FROM response_payments WHERE response_id=? AND state='paid' AND ${applied}`).bind(`capture:${payment.responseId}:${payment.attempt}`,created,payment.responseId,event.id,now),
        ...(read ? [
          this.db.prepare(`INSERT INTO audit_entries(id,workspace_id,kind,actor_operator_id,subject_type,subject_id,details_json,created_at)
            SELECT ?,workspace_id,'response.payment-read-from-stripe',?,'response',id,'{}',? FROM responses WHERE id=? AND ${applied}`)
            .bind(crypto.randomUUID(), read.operatorId, now, payment.responseId, event.id, now),
          // Before anything counts the order: one that went back in full takes no place and closes no form.
          ...(read.refunds.length ? this.refunds.statements(payment, { id: `${event.id}:refunds`, type: 'refund.reconciled', created: Math.max(...read.refunds.map(refund => refund.created)) }, [],
            { listed: read.refunds.map(refund => ({ stripe_id: refund.id, amount: refund.amount, status: statusOf(refund.status) })) }, { sql: `SELECT 1 WHERE ${applied}`, params: [event.id, now] }) : []),
        ] : []),
        this.db.prepare(`UPDATE invitation_participants SET response_status = 'completed', completed_at = ?, completion_step_id = ?
          WHERE id = (SELECT participant_id FROM responses WHERE id = ?) AND ${paid}`).bind(now, payment.completionStepId, payment.responseId, payment.responseId, event.id, now),
        this.db.prepare(`UPDATE mail_deliveries SET status = 'cancelled', reason = 'Response completed.', updated_at = ?
          WHERE kind = 'reminder' AND status = 'pending' AND participant_id = (SELECT participant_id FROM responses WHERE id = ?) AND ${paid}`).bind(now, payment.responseId, payment.responseId, event.id, now),
        ...closeFullForm(this.db, flowOfResponse(payment.responseId), now, paid, payment.responseId, event.id, now),
        alertPaidWithoutPlace(this.db, payment.responseId, now, paid, payment.responseId, event.id, now),
      ] : []),
    ])
    if (sessionId && (transition.to === 'paid' || transition.to === 'processing') && !results[1].meta.changes) {
      const current = await this.forResponse(payment.responseId)
      if (current?.attempt !== payment.attempt || current.checkoutSessionId !== sessionId) {
        await this.checkout.conflict(payment.responseId, payment.attempt, sessionId, event.id)
      }
    }
    const outcome = (results[0].results[0] as { outcome?: string } | undefined)?.outcome
    return outcome === undefined ? 'duplicate' as const : outcome === 'applied' && (results[1].meta.changes ?? 0) > 0 ? 'applied' as const : 'unchanged' as const
  }
}
