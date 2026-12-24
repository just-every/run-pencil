import type { D1Sql } from '../../../base/import-kit/src/d1/types'
import type { PaymentRow } from './repository'

export type RefundEvent = { id: string; type: string; created: number }
export type RefundStatus = 'pending' | 'succeeded' | 'failed' | 'canceled'
export type RefundAttempt = { id: string; amount: number; stripe_id: string | null; status: RefundStatus; created_at: number; sent_at: number }
/** What Stripe reported for one attempt: its Refund object and status, or no object when Stripe refused the request. */
export type RefundOutcome = { key: string; stripeId: string | null; status: RefundStatus }
/** A refund Stripe holds for the payment that no attempt made, as Stripe last listed it. */
export type OtherRefund = { stripe_id: string; amount: number; status: RefundStatus }
/** Refunds Stripe listed by id and payment method details supplied by the event. */
export type OtherRefunds = { listed?: OtherRefund[]; method?: { type?: string; last4?: string } }

/** Pencil 0.7.3 sent this idempotency key and no metadata, so Stripe's Refund objects cannot name the request. */
export const legacyAttempt = (attempt: { id: string }) => attempt.id.startsWith('pencil-refund:')

export class RefundRepository {
  constructor(private readonly db: D1Database) {}

  async reserve(payment: PaymentRow, amount: number, key: string, now: number) {
    const results = await this.db.batch([
      this.db.prepare(`UPDATE response_payments SET refund_requested = ?
        WHERE response_id = ? AND refund_requested = 0 AND state IN ('paid','partially_refunded')
        AND ? <= COALESCE(total,provider_amount,amount) - refunded_amount`).bind(amount, payment.responseId, amount),
      this.db.prepare(`INSERT INTO payment_refund_attempts(id,response_id,amount,status,created_at,sent_at)
        SELECT ?,?,?,'pending',?,? WHERE changes() = 1`).bind(key, payment.responseId, amount, now, now),
    ])
    return results[1].meta.changes === 1
  }

  /** Claim the next send of an attempt Stripe has not answered. The claim succeeds for one caller only, while the
   * attempt is still unconfirmed, its key is still inside Stripe's retention and no earlier send can be in flight. */
  async resend(key: string, now: number, keyWindowSeconds: number, quietSeconds: number) {
    const result = await this.db.prepare(`UPDATE payment_refund_attempts SET sent_at = ?
      WHERE id = ? AND status = 'pending' AND stripe_id IS NULL AND created_at > ? AND sent_at <= ?`)
      .bind(now, key, now - keyWindowSeconds, now - quietSeconds).run()
    return result.meta.changes === 1
  }

  async seen(eventId: string) {
    return Boolean(await this.db.prepare('SELECT 1 FROM payment_events WHERE id = ?').bind(eventId).first())
  }

  async attempts(responseId: string) {
    return (await this.db.prepare('SELECT id,amount,stripe_id,status,created_at,sent_at FROM payment_refund_attempts WHERE response_id = ?')
      .bind(responseId).all<RefundAttempt>()).results
  }

  async others(responseId: string) {
    return (await this.db.prepare('SELECT stripe_id,amount,status FROM payment_other_refunds WHERE response_id = ?')
      .bind(responseId).all<OtherRefund>()).results
  }

  /** Record provider evidence once: every change, the movement and the payment state commit together, and only
   * when this event has not been recorded before. The total is recomputed from the current status of each attempt
   * and of each refund made elsewhere, plus the amount booked before refunds had identities.
   *
   * A refund's status moves one way: a pending one takes any status and a succeeded one can still fail. An attempt
   * Stripe refused without a Refund object reopens only for a succeeded refund that carries its key.
   *
   * The amount counted for refunds made elsewhere falls only with the refund it belongs to: when that refund,
   * held by its id, fails or is canceled, or when it moves to the attempt that made it. A refund counted for the
   * first time takes the place of an amount booked without an identity before any more is added. */
  async apply(payment: PaymentRow, event: RefundEvent, outcomes: RefundOutcome[], others: OtherRefunds = {}) {
    const [recorded] = await this.db.batch(this.statements(payment, event, outcomes, others))
    return recorded.meta.changes ? 'applied' : 'duplicate'
  }

  /** The same as statements, for a batch that also records the payment. Nothing is written unless `when` holds. */
  statements(payment: PaymentRow, event: RefundEvent, outcomes: RefundOutcome[], others: OtherRefunds = {}, when: D1Sql = { sql: 'SELECT 1' }) {
    const id = payment.responseId, occurred = new Date(event.created * 1000).toISOString(), now = new Date().toISOString()
    const fresh = 'EXISTS(SELECT 1 FROM payment_events WHERE id = ? AND received_at = ?)'
    const identified = `(SELECT COALESCE(SUM(amount),0) FROM payment_refund_attempts
        WHERE response_id = response_payments.response_id AND status = 'succeeded')
      + (SELECT COALESCE(SUM(amount),0) FROM payment_other_refunds
        WHERE response_id = response_payments.response_id AND status = 'succeeded')`
    const total = `other_refunded + ${identified}`
    return [
      this.db.prepare(`INSERT OR IGNORE INTO payment_events(id,type,response_id,outcome,created_at,received_at)
        SELECT ?,?,?,'applied',?,? WHERE EXISTS (${when.sql})`).bind(event.id, event.type, id, occurred, now, ...(when.params ?? [])),
      ...outcomes.map(row => this.db.prepare(`UPDATE payment_refund_attempts SET status = ?, stripe_id = ?
        WHERE ${fresh} AND id = ? AND response_id = ? AND (stripe_id IS NULL OR stripe_id = ?) AND
        (status = 'pending' OR (status = 'succeeded' AND ? IN ('failed','canceled')) OR
          (stripe_id IS NULL AND ? IS NOT NULL AND status IN ('failed','canceled') AND ? = 'succeeded'))`)
        .bind(row.status, row.stripeId, event.id, now, row.key, id, row.stripeId, row.status, row.stripeId, row.status)),
      // A refund an attempt now holds is that attempt's own and is counted there alone.
      this.db.prepare(`DELETE FROM payment_other_refunds WHERE ${fresh} AND response_id = ? AND stripe_id IN
        (SELECT stripe_id FROM payment_refund_attempts WHERE response_id = ? AND stripe_id IS NOT NULL)`).bind(event.id, now, id, id),
      ...(others.listed ?? []).flatMap(row => [
        ...(row.status === 'succeeded' ? [this.db.prepare(`UPDATE response_payments SET other_refunded = MAX(0, other_refunded - ?)
          WHERE ${fresh} AND response_id = ? AND other_refunded > 0
          AND NOT EXISTS(SELECT 1 FROM payment_other_refunds WHERE stripe_id = ? AND status != 'pending')
          AND NOT EXISTS(SELECT 1 FROM payment_refund_attempts WHERE stripe_id = ?)`)
          .bind(row.amount, event.id, now, id, row.stripe_id, row.stripe_id)] : []),
        this.db.prepare(`INSERT INTO payment_other_refunds(stripe_id,response_id,amount,status)
          SELECT ?,?,?,? WHERE ${fresh} AND NOT EXISTS(SELECT 1 FROM payment_refund_attempts WHERE stripe_id = ?)
          ON CONFLICT(stripe_id) DO UPDATE SET status = excluded.status
          WHERE payment_other_refunds.response_id = excluded.response_id AND (payment_other_refunds.status = 'pending'
            OR (payment_other_refunds.status = 'succeeded' AND excluded.status IN ('failed','canceled')))`)
          .bind(row.stripe_id, id, row.amount, row.status, event.id, now, row.stripe_id),
      ]),
      ...(others.method ? [this.db.prepare(`UPDATE response_payments
        SET method_type = COALESCE(?,method_type), method_last4 = COALESCE(?,method_last4)
        WHERE ${fresh} AND response_id = ? AND state IN ('paid','partially_refunded','refunded')`)
        .bind(others.method.type ?? null, others.method.last4 ?? null, event.id, now, id)] : []),
      this.db.prepare(`UPDATE response_payments SET refund_requested = COALESCE(
        (SELECT amount FROM payment_refund_attempts WHERE response_id = ? AND status = 'pending'),0)
        WHERE ${fresh} AND response_id = ?`).bind(id, event.id, now, id),
      this.db.prepare(`INSERT INTO payment_movements(id,response_id,amount,occurred_at)
        SELECT ?,response_id,refunded_amount - (${total}),? FROM response_payments
        WHERE ${fresh} AND response_id = ? AND refunded_amount != (${total})`).bind(event.id, occurred, event.id, now, id),
      this.db.prepare(`UPDATE response_payments SET refunded_amount = (${total}),
        state = CASE WHEN (${total}) = COALESCE(total,provider_amount,amount) THEN 'refunded'
          WHEN (${total}) > 0 THEN 'partially_refunded' ELSE 'paid' END,
        state_changed_at = ?, updated_at = ? WHERE ${fresh} AND response_id = ? AND refunded_amount != (${total})`)
        .bind(now, now, event.id, now, id),
    ]
  }
}
