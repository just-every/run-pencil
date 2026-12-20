import { NotFoundError } from '../../shared/errors'
import type { PaymentState } from '../../shared/payments'
import { responseScope } from './scope'

type Offer = { stepId: string; mode: 'one_time' | 'subscription' | 'donation'; interval: 'month' | 'year' | null }
type Counts = { testResponses: number; importedResponses: number; withoutPayment: number }
type Group = {
  stepId: string; environment: 'test' | 'live'; currency: 'usd'; state: PaymentState
  subscriptionStatus: string | null; count: number; capturedCents: number | null; refundedCents: number
}

// Use the same released selection as the signed-in ledger, before pagination. The
// current payment is unique per response. Joining event or movement history here
// would multiply captures on retries, subscription updates and partial refunds.
export async function paymentOutcomes(db: D1Database, workspaceId: string, flowId: string, revisionId: string) {
  const published = await db.prepare(`SELECT 1 FROM flow_revisions v JOIN flows f ON f.id=v.flow_id
    WHERE f.workspace_id=? AND f.id=? AND v.id=? AND v.state='published'`)
    .bind(workspaceId, flowId, revisionId).first()
  if (!published) throw new NotFoundError('This published revision is not part of the selected flow.')

  const cutoff = new Date().toISOString()
  const { where, bindings } = responseScope(workspaceId, flowId, { revisionId }, cutoff)
  const [steps, responses, payments] = await db.batch([
    db.prepare(`SELECT stable_id AS stepId, COALESCE(json_extract(question_settings_json,'$.payment.mode'),'one_time') AS mode,
        json_extract(question_settings_json,'$.payment.interval') AS interval
      FROM flow_steps WHERE revision_id=? AND kind='payment' ORDER BY position`).bind(revisionId),
    db.prepare(`SELECT COUNT(*) FILTER (WHERE r.is_test=1) AS testResponses,
        COUNT(*) FILTER (WHERE r.source='imported') AS importedResponses,
        COUNT(*) FILTER (WHERE r.is_test=0 AND r.source!='imported' AND p.response_id IS NULL) AS withoutPayment
      FROM responses r LEFT JOIN response_payments p ON p.response_id=r.id WHERE ${where}`).bind(...bindings),
    db.prepare(`SELECT p.step_id AS stepId, CASE WHEN p.livemode=1 THEN 'live' ELSE 'test' END AS environment,
        p.currency, p.state, p.subscription_status AS subscriptionStatus, COUNT(*) AS count,
        CASE WHEN p.state IN ('paid','partially_refunded','refunded') AND COUNT(p.total)=COUNT(*)
          THEN SUM(p.total) END AS capturedCents, SUM(p.refunded_amount) AS refundedCents
      FROM responses r JOIN response_payments p ON p.response_id=r.id
      WHERE ${where} AND r.is_test=0 AND r.source!='imported'
      GROUP BY p.step_id, p.livemode, p.currency, p.state, p.subscription_status
      ORDER BY p.step_id, p.livemode, p.currency, p.state, p.subscription_status`).bind(...bindings),
  ])
  const offers = (steps.results as Offer[]).map(({ stepId, mode, interval }) => ({
    stepId, mode, interval,
    outcomes: (payments.results as Group[]).filter(row => row.stepId === stepId).map(row => ({
      environment: row.environment, currency: row.currency, state: row.state, count: row.count,
      subscriptionStatus: interval ? row.subscriptionStatus ?? 'unknown' : null,
      capturedCents: Number.isSafeInteger(row.capturedCents) ? row.capturedCents : null,
      refundedCents: Number.isSafeInteger(row.refundedCents) ? row.refundedCents : null,
    })),
  }))
  const { testResponses, importedResponses, withoutPayment } = responses.results[0] as Counts
  return { flowId, revisionId, cutoff, testResponses, importedResponses, withoutPayment, offers }
}
