import type { PaymentRow } from './repository'

export type RefundEvent = { id: string; type: string; created: number }
export type RefundStatus = 'pending' | 'succeeded' | 'failed' | 'canceled'
type Attempt = { id: string; amount: number; stripe_id: string | null; status: RefundStatus }

export class RefundRepository {
  constructor(private readonly db: D1Database) {}

  async reserve(payment: PaymentRow, amount: number, key: string) {
    const results = await this.db.batch([
      this.db.prepare(`UPDATE response_payments SET refund_requested = ?
        WHERE response_id = ? AND refund_requested = 0 AND state IN ('paid','partially_refunded')
        AND ? <= COALESCE(total,provider_amount,amount) - refunded_amount`).bind(amount, payment.responseId, amount),
      this.db.prepare(`INSERT INTO payment_refund_attempts(id,response_id,amount,status)
        SELECT ?,?,?,'pending' WHERE changes() = 1`).bind(key, payment.responseId, amount),
    ])
    return results[1].meta.changes === 1
  }

  async attempts(responseId: string) {
    return (await this.db.prepare('SELECT id,amount,stripe_id,status FROM payment_refund_attempts WHERE response_id = ?')
      .bind(responseId).all<Attempt>()).results
  }

  /** Write the movement and payment state in the same transaction as the provider evidence.
   * Recompute the total from each attempt's current status, including failures after an initial success. */
  private async record(payment: PaymentRow, event: RefundEvent, changes: D1PreparedStatement[]) {
    const id = payment.responseId, occurred = new Date(event.created * 1000).toISOString(), now = new Date().toISOString()
    const total = `other_refunded + (SELECT COALESCE(SUM(amount),0) FROM payment_refund_attempts
      WHERE response_id = response_payments.response_id AND status = 'succeeded')`
    const results = await this.db.batch([
      this.db.prepare(`INSERT OR IGNORE INTO payment_events(id,type,response_id,outcome,created_at,received_at)
        VALUES (?,?,?,'applied',?,?)`).bind(event.id, event.type, id, occurred, now),
      ...changes,
      this.db.prepare(`INSERT INTO payment_movements(id,response_id,amount,occurred_at)
        SELECT ?,response_id,refunded_amount - (${total}),? FROM response_payments
        WHERE response_id = ? AND refunded_amount != (${total})`).bind(event.id, occurred, id),
      this.db.prepare(`UPDATE response_payments SET refunded_amount = (${total}),
        state = CASE WHEN (${total}) = COALESCE(total,provider_amount,amount) THEN 'refunded'
          WHEN (${total}) > 0 THEN 'partially_refunded' ELSE 'paid' END,
        state_changed_at = ?, updated_at = ? WHERE response_id = ? AND refunded_amount != (${total})`)
        .bind(now, now, id),
    ])
    return results[0].meta.changes ? 'applied' : 'duplicate'
  }

  async outcome(payment: PaymentRow, event: RefundEvent, key: string, stripeId: string | null, status: RefundStatus) {
    return this.record(payment, event, [
      this.db.prepare(`UPDATE payment_refund_attempts SET status = ?, stripe_id = ?
        WHERE changes() = 1 AND id = ? AND response_id = ? AND (stripe_id IS NULL OR stripe_id = ?) AND
        (status = 'pending' OR (status = 'succeeded' AND ? IN ('failed','canceled')))`)
        .bind(status, stripeId, key, payment.responseId, stripeId, status),
      this.db.prepare(`UPDATE response_payments SET refund_requested = COALESCE(
        (SELECT amount FROM payment_refund_attempts WHERE response_id = ? AND status = 'pending'),0)
        WHERE response_id = ? AND changes() = 1`).bind(payment.responseId, payment.responseId),
    ])
  }

  async external(payment: PaymentRow, event: RefundEvent, amount: number, method: {type?: string; last4?: string}) {
    return this.record(payment, event, [
      this.db.prepare(`UPDATE response_payments SET other_refunded = MAX(other_refunded,?),
        method_type = COALESCE(?,method_type), method_last4 = COALESCE(?,method_last4)
        WHERE changes() = 1 AND response_id = ? AND state IN ('paid','partially_refunded','refunded')`)
        .bind(amount, method.type ?? null, method.last4 ?? null, payment.responseId),
    ])
  }
}
