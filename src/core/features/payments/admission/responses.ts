import { holdMinutes } from '../../../shared/payments'

/** RESP-008 and RESP-009 on payment forms: a response holds an admission place only once Stripe has paid it. A part
 * refund keeps the place, a full refund gives it back. NOT IN would exceed D1's expression depth in reminder claims. */
export const unpaidResponseSql = (responseId: string) => `EXISTS (SELECT 1 FROM response_payments unpaid WHERE unpaid.response_id = ${responseId} AND unpaid.state IN ('pending','processing','failed','expired','cancelled','refunded'))`
export const admittedResponseSql = (alias: string) => `${alias}.state = 'released' AND ${alias}.is_test = 0 AND NOT ${unpaidResponseSql(`${alias}.id`)}`
/** An instant in SQL, in the same form as a stored one. */
export const sqlInstant = (shift: string) => `strftime('%Y-%m-%dT%H:%M:%fZ', 'now', ${shift})`
/** An unpaid order that somebody can still pay for, or has paid without word from Stripe yet. It ends with the page:
 * a page counts until Stripe confirms its end, however long that takes, or until the owner offers its place again. A create
 * without an answer counts for as long as its page could be paid. A bank payment on its way counts until it is settled.
 * Restored orders carry no return key, so their pages hold nothing. */
export const openCheckoutSql = (responseId: string) => `EXISTS (SELECT 1 FROM response_payments owed
  LEFT JOIN checkout_attempts page ON page.response_id = owed.response_id AND page.attempt = owed.attempt
  WHERE owed.response_id = ${responseId} AND page.offered_at IS NULL AND (owed.state = 'processing'
    OR (owed.state IN ('pending','failed') AND owed.payment_intent_id IS NULL AND owed.return_token_hash IS NOT NULL AND page.ended_at IS NULL
      AND page.started_at > CASE WHEN page.session_id IS NULL THEN ${sqlInstant(`'-${holdMinutes + 5} minutes'`)} ELSE '' END)))`
/** An order whose time to pay is long over while Stripe has not said how it ended: an hour after the page, or 14 days for
 * a bank payment. The owner's decision to offer the place again does not end the question, only the hold. */
export const unconfirmedSql = (responseId: string) => `EXISTS (SELECT 1 FROM response_payments owed
  JOIN checkout_attempts page ON page.response_id = owed.response_id AND page.attempt = owed.attempt
  WHERE owed.response_id = ${responseId} AND page.ended_at IS NULL AND (page.offered_at IS NULL OR page.offered_by_owner = 1)
    AND ((owed.state = 'processing' AND owed.state_changed_at <= ${sqlInstant("'-14 days'")})
      OR (owed.state IN ('pending','failed') AND owed.payment_intent_id IS NULL AND owed.return_token_hash IS NOT NULL
        AND page.session_id IS NOT NULL AND page.started_at <= ${sqlInstant(`'-${holdMinutes + 60} minutes'`)})))`
/** A paid order that waits in quarantine for the owner. */
export const reviewSql = (alias: string) => `(${alias}.state = 'quarantined'
  AND EXISTS (SELECT 1 FROM response_payments kept WHERE kept.response_id = ${alias}.id AND kept.state IN ('paid','partially_refunded')))`
/** A place that is held and not taken: an open checkout, or a paid order under review. */
export const heldResponseSql = (alias: string) => `${alias}.is_test = 0 AND (${openCheckoutSql(`${alias}.id`)} OR ${reviewSql(alias)})`
/** Not paid in full, or part of it went back. The place is kept, but no new message to the team starts from such an order. */
export const unsettledResponseSql = (responseId: string) => `EXISTS (SELECT 1 FROM response_payments unsettled WHERE unsettled.response_id = ${responseId} AND unsettled.state != 'paid')`
/** Answers are read together, and followed up, only while nothing of the payment went back. */
export const unrefundedResponseSql = (alias: string) => `${alias}.state = 'released' AND ${alias}.is_test = 0 AND NOT ${unsettledResponseSql(`${alias}.id`)}`
