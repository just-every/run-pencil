import { ValidationError } from '../../shared/errors'
import { paymentSettings } from '../../shared/payments'
import { placesGoneSql, placesSql } from '../payments/admission'

export type HistoryQuery = { at?: string; beforeNumber?: number; beforeChange?: number }
type Publication = { revisionId: string; number: number; publishedAt: string | null }
type PaymentStep = { stepId: string; settings: string }
type Change = { sequence: number; changedAt: string; reason: string }
type Snapshot = Publication & {
  status: string; closedAt: string | null; closeReason: string | null; targetReached: number
  deadlineAt: string | null; targetCompletedResponses: number | null; restricted: number
  supersededAt: string | null; recordedFrom: string | null; latestReason: string | null; latestAt: string | null
}

// Never project the graph, product labels, provider references or answers.
function offer({ stepId, settings }: PaymentStep) {
  const payment = paymentSettings({ kind: 'payment', questionSettings: JSON.parse(settings) })
  if (!payment) throw new ValidationError('Published pricing is unavailable.')
  const variable = payment.calculationId || payment.options.length || payment.customDonation ||
    payment.products.some(item => item.quantityStepId)
  return { stepId, mode: payment.mode ?? 'one_time', interval: payment.interval ?? null, currency: 'USD',
    fixedSubtotalCents: variable ? null : payment.products.reduce((sum, item) => sum + item.unitAmount * (item.quantity ?? 1), 0) }
}

const unknown = { state: 'unknown', reason: 'missing_history', effectiveAt: null }
function admission(row: Snapshot, at: string, live: boolean) {
  const { latestReason: reason, latestAt, deadlineAt } = row
  const opening = reason === 'published' || reason === 'reopened'
  if (reason === 'archive' || (live && row.status === 'archived')) {
    return { state: 'closed', reason: 'archive', effectiveAt: reason === 'archive' ? latestAt : null }
  }
  // A lazy deadline write can arrive well after the actual cutoff.
  if (deadlineAt && Date.parse(deadlineAt) <= Date.parse(at) &&
      (!reason || opening || reason === 'deadline' || (latestAt && Date.parse(latestAt) >= Date.parse(deadlineAt)))) {
    // Published after its closing time, it was shut from its publication on.
    const { publishedAt } = row
    return { state: 'closed', reason: 'deadline', effectiveAt: publishedAt && Date.parse(publishedAt) > Date.parse(deadlineAt) ? publishedAt : deadlineAt }
  }
  if (live && (row.status !== 'open' || row.closedAt || row.targetReached)) {
    if (reason && !opening) return { state: 'closed', reason, effectiveAt: latestAt }
    return { state: 'closed', reason: row.closeReason ?? (row.targetReached ? 'target' : 'closed'), effectiveAt: row.closedAt }
  }
  if (!reason) return live ? { state: 'open', reason: 'current', effectiveAt: null } : unknown
  return { state: opening ? 'open' : 'closed', reason, effectiveAt: latestAt }
}

// Historical selection depends only on dated publications and transitions.
// Current state and admitted counts are consulted only for a live read.
export async function history(db: D1Database, workspaceId: string, flowId: string, query: HistoryQuery) {
  const now = new Date()
  const instant = query.at ? new Date(query.at) : now
  if (!Number.isFinite(instant.getTime()) || instant > now) throw new ValidationError('Choose a valid instant through now.')
  const at = instant.toISOString(), live = query.at === undefined
  const native = `WITH publications AS (
    SELECT v.*, f.status FROM flow_revisions v JOIN flows f ON f.id=v.flow_id
    WHERE f.workspace_id=? AND f.id=? AND v.state='published'
      AND NOT EXISTS(SELECT 1 FROM form_import_revisions WHERE revision_id=v.id))`
  const selected = `${native}, selected AS (
    SELECT * FROM publications WHERE ${live ? 'is_current=1' : 'published_at<=? OR published_at IS NULL'}
    ORDER BY number DESC LIMIT 1)`
  const args = [workspaceId, flowId, ...(live ? [] : [at])]
  const [snapshot, steps, events, revisions] = await db.batch([
    db.prepare(`${selected}
      SELECT v.id AS revisionId,v.number,v.published_at AS publishedAt,v.status,
        v.admission_closed_at AS closedAt,v.admission_close_reason AS closeReason,
        v.deadline_at AS deadlineAt,${placesSql('v')} AS targetCompletedResponses,
        json_type(v.form_settings_json,'$.access')='object' AS restricted,
        (SELECT published_at FROM publications WHERE number>v.number ORDER BY number LIMIT 1) AS supersededAt,
        (SELECT changed_at FROM flow_admissions WHERE revision_id=v.id AND sequence=1) AS recordedFrom,
        a.reason AS latestReason,a.changed_at AS latestAt,
        CASE WHEN ? THEN ${placesGoneSql('v.flow_id')} ELSE 0 END AS targetReached
      FROM selected v LEFT JOIN flow_admissions a ON a.revision_id=v.id AND a.changed_at<=?
      WHERE v.published_at IS NOT NULL ORDER BY a.sequence DESC LIMIT 1`).bind(...args, Number(live), at),
    db.prepare(`${selected} SELECT s.stable_id AS stepId,s.question_settings_json AS settings
      FROM selected v JOIN flow_steps s ON s.revision_id=v.id WHERE s.kind='payment' ORDER BY s.position`).bind(...args),
    db.prepare(`${selected} SELECT sequence,changed_at AS changedAt,reason
      FROM selected v JOIN flow_admissions a ON a.revision_id=v.id
      WHERE changed_at<=? AND sequence<? ORDER BY sequence DESC LIMIT 51`).bind(...args, at, query.beforeChange ?? Number.MAX_SAFE_INTEGER),
    db.prepare(`${native} SELECT id AS revisionId,number,published_at AS publishedAt FROM publications
      WHERE number<? ORDER BY number DESC LIMIT 51`).bind(workspaceId, flowId, query.beforeNumber ?? Number.MAX_SAFE_INTEGER),
  ])
  const row = snapshot.results[0] as Snapshot | undefined
  const publications = revisions.results as Publication[], changes = row ? events.results as Change[] : []
  return { flowId, at, live, storedStatus: live && row ? row.status : null,
    publications: publications.slice(0, 50), nextNumber: publications.length > 50 ? publications[49].number : null,
    publication: row ? { revisionId: row.revisionId, number: row.number, publishedAt: row.publishedAt,
      supersededAt: row.supersededAt, deadlineAt: row.deadlineAt, targetCompletedResponses: row.targetCompletedResponses,
      restricted: Boolean(row.restricted), offers: (steps.results as PaymentStep[]).map(offer) } : null,
    admission: row ? admission(row, at, live) : unknown, recordedFrom: row?.recordedFrom ?? null,
    changes: changes.slice(0, 50), nextChange: changes.length > 50 ? changes[49].sequence : null }
}
