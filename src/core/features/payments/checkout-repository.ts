import type { D1Sql } from '../../../base/import-kit/src/d1/types'
import type { PaymentRow } from './repository'

// This statement runs inside the response transaction. No row from old code or
// a restored archive is eligible to initiate a create.
export function checkoutAttempt(db: D1Database, responseId: string, attempt: number, now: string) {
  return db.prepare(`INSERT INTO checkout_attempts(response_id,attempt,livemode,started_at,support_code,quoted_amount,offer_mode)
    SELECT response_id,attempt,livemode,?,?,amount,coalesce(json_extract(checkout_settings_json,'$.mode'),'one_time')
    FROM response_payments
    WHERE response_id=? AND attempt=? AND state='pending' AND changes()=1`)
    .bind(now, 'PC-' + crypto.randomUUID().replaceAll('-', '').toUpperCase(), responseId, attempt)
}

export const unresolvedEvent = (id: string) => `EXISTS (SELECT 1 FROM payment_events
  WHERE response_id=${id} AND outcome='unchanged'
    AND type IN ('checkout.session.completed','checkout.session.async_payment_succeeded'))`

export const noConflict = (id: string) => `NOT EXISTS (SELECT 1 FROM checkout_attempts disputed
  WHERE disputed.response_id=${id} AND disputed.conflict_session_id IS NOT NULL)`

export class CheckoutRepository {
  constructor(private readonly db: D1Database) {}

  // Stripe can prune keys after 24 hours. Start the clock at the local commit,
  // never at a retry, and reserve more than both 15s provider timeouts.
  async claim(payment: PaymentRow, operation: string) {
    const now = Date.now(), until = new Date(now + 60_000).toISOString()
    const row = await this.db.prepare(`UPDATE checkout_attempts SET operation_hash=?,claim_until=?
      WHERE response_id=? AND attempt=? AND started_at BETWEEN ? AND ?
        AND (operation_hash IS NULL OR operation_hash=?) AND (claim_until IS NULL OR claim_until<=?)
        AND session_id IS NULL AND ending_at IS NULL AND ended_at IS NULL AND ${noConflict('checkout_attempts.response_id')}
        AND EXISTS (SELECT 1 FROM response_payments p WHERE p.response_id=checkout_attempts.response_id
          AND p.attempt=checkout_attempts.attempt AND p.checkout_session_id IS NULL AND p.state='pending'
          AND p.return_token_hash IS NOT NULL) RETURNING claim_until`)
      .bind(operation, until, payment.responseId, payment.attempt, new Date(now - 23 * 3600_000).toISOString(),
        new Date(now).toISOString(), operation, new Date(now).toISOString()).first()
    return row ? until : undefined
  }

  release(payment: PaymentRow, until: string) {
    return this.db.prepare('UPDATE checkout_attempts SET claim_until=NULL WHERE response_id=? AND attempt=? AND claim_until=?')
      .bind(payment.responseId, payment.attempt, until).run()
  }

  async record(payment: PaymentRow, until: string, id: string, url: string, expiresAt: string) {
    return !!await this.db.prepare(`UPDATE response_payments SET checkout_session_id=?,checkout_url=?,checkout_expires_at=?,updated_at=?
      WHERE response_id=? AND attempt=? AND checkout_session_id IS NULL AND state IN ('pending','failed')
      AND ${noConflict('response_payments.response_id')} AND EXISTS (SELECT 1 FROM checkout_attempts a
        WHERE a.response_id=response_payments.response_id AND a.attempt=response_payments.attempt
          AND a.claim_until=? AND a.session_id IS NULL AND a.ending_at IS NULL) RETURNING response_id`)
      .bind(id, url, expiresAt, new Date().toISOString(), payment.responseId, payment.attempt, until).first()
  }

  // Fence URL handoff before contacting Stripe. A lost expire reply keeps the
  // fence across restart. Only another explicit End can retry this exact ID.
  async beginEnd(payment: PaymentRow, guard?: D1Sql) {
    const now = Date.now(), until = new Date(now + 60_000).toISOString()
    const row = await this.db.prepare(`UPDATE checkout_attempts SET ending_at=COALESCE(ending_at,?),claim_until=?
      WHERE response_id=? AND attempt=? AND session_id=? AND ended_at IS NULL
        AND (claim_until IS NULL OR claim_until<=?) AND ${noConflict('checkout_attempts.response_id')}
        AND EXISTS (SELECT 1 FROM response_payments p WHERE p.response_id=checkout_attempts.response_id
          AND p.attempt=checkout_attempts.attempt AND p.checkout_session_id=checkout_attempts.session_id
          AND p.state IN ('pending','failed','expired','cancelled') AND p.payment_intent_id IS NULL AND p.return_token_hash=?)
        ${guard ? `AND EXISTS (${guard.sql})` : ''}
        RETURNING response_id`).bind(new Date(now).toISOString(), until, payment.responseId, payment.attempt,
          payment.checkoutSessionId, new Date(now).toISOString(), payment.returnTokenHash, ...(guard?.params ?? [])).first()
    return row ? until : undefined
  }

  async cancel(payment: PaymentRow, until: string) {
    const now = new Date().toISOString()
    const [update, receipt] = await this.db.batch([
      this.db.prepare(`UPDATE response_payments SET state='cancelled',checkout_url=NULL,state_changed_at=?,updated_at=?
        WHERE response_id=? AND attempt=? AND checkout_session_id=? AND state IN ('pending','failed','expired','cancelled')
          AND payment_intent_id IS NULL AND ${noConflict('response_payments.response_id')}
          AND EXISTS (SELECT 1 FROM checkout_attempts a WHERE a.response_id=response_payments.response_id
            AND a.attempt=response_payments.attempt AND a.session_id=response_payments.checkout_session_id
            AND a.claim_until=? AND a.ending_at IS NOT NULL AND a.ended_at IS NULL)
        RETURNING response_id`).bind(now, now, payment.responseId, payment.attempt, payment.checkoutSessionId, until),
      this.db.prepare(`UPDATE checkout_attempts SET ended_at=? WHERE response_id=? AND attempt=? AND session_id=?
        AND changes()=1 RETURNING response_id`).bind(now, payment.responseId, payment.attempt, payment.checkoutSessionId),
    ])
    return update.results.length === 1 && receipt.results.length === 1
  }

  // Keep an exact provider reference for manual reconciliation, even when a
  // newer attempt has taken the response. Never apply it to the newer quote.
  conflict(responseId: string, attempt: number, session: string, event?: string) {
    return this.db.prepare(`UPDATE checkout_attempts SET conflict_session_id=?,conflict_event_id=?
      WHERE response_id=? AND attempt=? AND conflict_event_id IS NULL`)
      .bind(session, event ?? null, responseId, attempt).run()
  }

  owner(session: string) {
    return this.db.prepare('SELECT response_id AS responseId,attempt,livemode FROM checkout_attempts WHERE session_id=?')
      .bind(session).first<{ responseId: string; attempt: number; livemode: number }>()
  }
}
