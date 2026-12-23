import { env, type D1Migration } from 'cloudflare:test'
import { expect } from 'vitest'
import { stripe, stripeEvent, type StripeChargeRefundedModel } from './payment-fixture'

declare const __PENCIL_CORE_MIGRATIONS__: D1Migration[]
export type Door = {
  /** The signed-in owner's request to an application route. */
  call: (path: string, data?: unknown, options?: { method?: string }) => Promise<Response>
  /** A respondent pays $40 through Checkout and the signed event marks it paid. */
  pay: () => Promise<{ responseId: string; intent: string; charge: string }>
}
export const posts = async (intent: string) => (await stripe.state()).requests.filter(row => row.method === 'POST' && row.path === '/v1/refunds' && row.form.payment_intent === intent)

/** One paid $40 response and what the owner, Stripe and the passing of time can do to its refunds. Storage is
 * touched only to simulate records carried forward from Pencil 0.7.3 and time passing. */
export function refundCases(door: Door) {
  const payments: Array<{ responseId: string; totals: () => Promise<{ pencil: number; stripe: number }> }> = []
  const payment = async (model: StripeChargeRefundedModel = 'A') => {
    const paid = await door.pay(), { responseId, intent, charge } = paid
    await stripe.setChargeRefundedModel(intent, model)
    const refunds = async () => (await stripe.state()).refunds.filter(row => row.payment_intent === intent)
    const ledger = async () => {
      const row = (await (await door.call('/api/app/payments')).json() as { payments: Array<{ responseId: string; flowId: string; submittedAt: string; state: string; refundedAmount: number }> }).payments.find(row => row.responseId === responseId)!
      // The owner must be able to tell whose payment a refund button is about to give back.
      expect(await env.DB.prepare('SELECT flow_id AS flowId, completed_at AS submittedAt FROM responses WHERE id=?').bind(responseId).first()).toEqual({ flowId: row.flowId, submittedAt: row.submittedAt })
      return { state: row.state, refunded: row.refundedAmount }
    }
    const refund = async (amount: number) => {
      const before = (await posts(intent)).length, response = await door.call(`/api/app/payments/${responseId}/refund`, { amount, confirm: true })
      const sent = (await posts(intent)).slice(before)
      return { status: response.status, message: (await response.json() as { message: string }).message, posts: sent.length, keys: sent.map(row => row.idempotencyKey) }
    }
    /** Pencil's refunded amount, Stripe's succeeded total and how many refunds Stripe holds. */
    const totals = async () => {
      const rows = await refunds()
      return { pencil: (await ledger()).refunded, stripe: rows.filter(row => row.status === 'succeeded').reduce((sum, row) => sum + row.amount, 0), stripeRefunds: rows.length }
    }
    /** Snapshot the current Charge under this payment's provider model when Stripe creates the event. */
    const chargeRefunded = async (request?: { id: string; idempotency_key: string }, at?: number) =>
      stripeEvent('charge.refunded', await stripe.charge(charge), { request, at })
    /** A partial refund Pencil 0.7.3 booked from the charge total, including its original ledger movement. */
    const partiallyRefundedBeforeUpgrade = async (amount: number, created: number) => {
      const carry = __PENCIL_CORE_MIGRATIONS__.find(row => row.name.startsWith('0081_'))!.queries
        .find(query => query.includes('SET other_refunded = refunded_amount'))!
      await env.DB.batch([
        env.DB.prepare("UPDATE response_payments SET refunded_amount = ?, state = 'partially_refunded' WHERE response_id = ?").bind(amount, responseId),
        env.DB.prepare(`${carry.trim().replace(/;$/, '')} AND response_id = ?`).bind(responseId),
        env.DB.prepare('INSERT INTO payment_movements(id,response_id,amount,occurred_at) VALUES (?,?,?,?)')
          .bind(`historical-refund:${responseId}`, responseId, -amount, new Date(created * 1000).toISOString()),
      ])
    }
    /** The reservation Pencil 0.7.3 held when the upgrade ran, carried forward by migration 0081's own statement. */
    const reservedBeforeUpgrade = async (amount: number) => {
      const carry = __PENCIL_CORE_MIGRATIONS__.find(row => row.name.startsWith('0081_'))!.queries.find(query => query.includes('INSERT INTO payment_refund_attempts'))!
      await env.DB.prepare('UPDATE response_payments SET refund_requested=? WHERE response_id=?').bind(amount, responseId).run()
      await env.DB.prepare(`${carry.trim().replace(/;$/, '')} AND response_id = ?`).bind(responseId).run()
      const key = `pencil-refund:${responseId}:${amount}`
      expect(await env.DB.prepare("SELECT id FROM payment_refund_attempts WHERE response_id=? AND status='pending'").bind(responseId).first()).toEqual({ id: key })
      return key
    }
    /** Time passes for the unconfirmed request: both since it was reserved and since it was last sent. */
    const passes = (seconds: number) => env.DB.prepare("UPDATE payment_refund_attempts SET created_at=created_at-?, sent_at=sent_at-? WHERE response_id=? AND status='pending'").bind(seconds, seconds, responseId).run()
    const lost = async (mode: 'drop' | 'drop-after-create' | 'server-error' | 'server-error-cached' | 'rate-limited', amount: number) => {
      await stripe.setRefundMode(intent, mode)
      try { return await refund(amount) } finally { await stripe.setRefundMode(intent, 'succeeded') }
    }
    /** Each further request for this payment is refused without reaching Stripe's refund API, whatever the amount. */
    const held = async (amounts: number[]) => {
      let last!: Awaited<ReturnType<typeof refund>>
      for (const amount of amounts) {
        last = await refund(amount)
        expect(last).toMatchObject({ status: 400, posts: 0, message: expect.stringContaining('will not send another refund') })
      }
      return last
    }
    payments.push({ responseId, totals })
    return { ...paid, refunds, refund, totals, ledger, chargeRefunded, partiallyRefundedBeforeUpgrade, reservedBeforeUpgrade, passes, lost, held }
  }
  return { payment, payments }
}

/** Pencil's ledger equals Stripe's succeeded refunds, across this many refunds of any status. */
export const settled = (pencil: number, stripeRefunds: number) => ({ pencil, stripe: pencil, stripeRefunds })
export const minute = 60
export type RefundCase = ReturnType<typeof refundCases>['payment']
