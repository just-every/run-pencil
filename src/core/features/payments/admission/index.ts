/** RESP-008 and RESP-009 on payment forms: a response holds an admission place only once Stripe has paid it. A part
 * refund keeps the place, a full refund gives it back. NOT IN would exceed D1's expression depth in reminder claims. */
export const unpaidResponseSql = (responseId: string) => `EXISTS (SELECT 1 FROM response_payments unpaid WHERE unpaid.response_id = ${responseId} AND unpaid.state IN ('pending','processing','failed','expired','cancelled','refunded'))`
export const admittedResponseSql = (alias: string) => `${alias}.state = 'released' AND ${alias}.is_test = 0 AND NOT ${unpaidResponseSql(`${alias}.id`)}`
/** Answers are read together, and followed up, only while nothing of the payment went back. */
export const unrefundedResponseSql = (alias: string) => `${admittedResponseSql(alias)} AND NOT EXISTS (SELECT 1 FROM response_payments returned WHERE returned.response_id = ${alias}.id AND returned.state = 'partially_refunded')`
