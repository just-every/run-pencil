import { z } from 'zod'
import { civilParts } from '../../shared/civilTime'
import { NotFoundError, ValidationError } from '../../shared/errors'
import { resourceId } from '../../shared/validation'
import type { ReportCadence, ReportScheduleSettings } from './savedModel'

export const reportScheduleInput = z.object({
  cadence: z.enum(['weekly', 'monthly']),
  operatorIds: z.array(resourceId).min(1).refine(ids => new Set(ids).size === ids.length),
}).strict()

// Perform calendar arithmetic on a local date, independent of DST and the sending window.
export function nextReportDate(date: string, cadence: ReportCadence) {
  const calendar = new Date(`${date}T00:00:00Z`)
  if (cadence === 'weekly') calendar.setUTCDate(calendar.getUTCDate() + (7 - (calendar.getUTCDay() + 6) % 7))
  else calendar.setUTCMonth(calendar.getUTCMonth() + 1, 1)
  return calendar.toISOString().slice(0, 10)
}

// Native operator admission is the authority for both scheduling and delivery.
export const eligibleReportOperator = `trim(o.email)<>'' AND EXISTS (
  SELECT 1 FROM operator_auth_links l JOIN oa_operators a ON a.id=l.auth_id
  WHERE l.operator_id=o.id AND a.status='active' AND a.email=lower(o.email)
)`

type ReportMailAvailability = { unavailableReason: string | null; ownerEmail: string | null }

export async function readReportSchedule(db: D1Database, workspaceId: string, viewId: string, mail: ReportMailAvailability): Promise<ReportScheduleSettings> {
  const [view, schedule, operators, recipients] = await db.batch([
    db.prepare('SELECT id FROM saved_report_views WHERE id=? AND workspace_id=?').bind(viewId, workspaceId),
    db.prepare(`SELECT s.cadence,s.enabled,s.next_due_date AS nextDueDate,w.time_zone AS timeZone
      FROM saved_report_schedules s JOIN saved_report_views v ON v.id=s.view_id JOIN workspaces w ON w.id=v.workspace_id
      WHERE v.id=? AND v.workspace_id=?`).bind(viewId, workspaceId),
    db.prepare(`SELECT o.id,o.display_name AS displayName,o.email FROM operators o
      WHERE o.workspace_id=? AND ${eligibleReportOperator} AND (? IS NULL OR lower(o.email)=?)
      ORDER BY o.display_name,o.id`).bind(workspaceId, mail.ownerEmail, mail.ownerEmail),
    db.prepare(`SELECT r.operator_id AS operatorId,d.due_date AS lastDueDate,d.status AS lastStatus
      FROM saved_report_recipients r JOIN saved_report_views v ON v.id=r.view_id
      LEFT JOIN saved_report_deliveries d ON d.id=(SELECT id FROM saved_report_deliveries
        WHERE view_id=r.view_id AND operator_id=r.operator_id ORDER BY due_date DESC LIMIT 1)
      WHERE v.id=? AND v.workspace_id=? ORDER BY r.operator_id`).bind(viewId, workspaceId),
  ])
  if (!view.results.length) throw new NotFoundError('This saved view is unavailable.')
  const current = schedule.results[0] as Omit<NonNullable<ReportScheduleSettings['schedule']>, 'enabled' | 'recipients'> & { enabled: number } | undefined
  return {
    unavailableReason: mail.unavailableReason,
    ownerOnly: mail.ownerEmail !== null,
    operators: operators.results as ReportScheduleSettings['operators'],
    schedule: current ? { ...current, enabled: Boolean(current.enabled), recipients: recipients.results as NonNullable<ReportScheduleSettings['schedule']>['recipients'] } : null,
  }
}

export async function saveReportSchedule(db: D1Database, workspaceId: string, viewId: string, input: z.infer<typeof reportScheduleInput>, mail: ReportMailAvailability) {
  const workspace = await db.prepare(`SELECT w.time_zone AS timeZone FROM saved_report_views v JOIN workspaces w ON w.id=v.workspace_id
    WHERE v.id=? AND w.id=?`).bind(viewId, workspaceId).first<{ timeZone: string }>()
  if (!workspace) throw new NotFoundError('This saved view is unavailable.')
  if (mail.unavailableReason) throw new ValidationError(mail.unavailableReason)
  const revision = crypto.randomUUID(), selected = JSON.stringify(input.operatorIds)
  const due = nextReportDate(civilParts(new Date(), workspace.timeZone).day, input.cadence)
  const [saved] = await db.batch([
    db.prepare(`INSERT INTO saved_report_schedules(view_id,cadence,enabled,next_due_date,revision)
      SELECT v.id,?,1,?,? FROM saved_report_views v WHERE v.id=? AND v.workspace_id=?
      AND ?=(SELECT count(*) FROM operators o WHERE o.workspace_id=v.workspace_id AND o.id IN (SELECT value FROM json_each(?))
        AND ${eligibleReportOperator} AND (? IS NULL OR lower(o.email)=?))
      ON CONFLICT(view_id) DO UPDATE SET cadence=excluded.cadence,enabled=1,revision=excluded.revision,
        next_due_date=CASE WHEN enabled=1 AND cadence=excluded.cadence THEN next_due_date ELSE excluded.next_due_date END`)
      .bind(input.cadence, due, revision, viewId, workspaceId, input.operatorIds.length, selected, mail.ownerEmail, mail.ownerEmail),
    db.prepare(`DELETE FROM saved_report_recipients WHERE view_id=?
      AND EXISTS (SELECT 1 FROM saved_report_schedules WHERE view_id=? AND revision=?)`).bind(viewId, viewId, revision),
    db.prepare(`INSERT INTO saved_report_recipients(view_id,operator_id)
      SELECT s.view_id,j.value FROM saved_report_schedules s CROSS JOIN json_each(?) j
      WHERE s.view_id=? AND s.revision=?`).bind(selected, viewId, revision),
  ])
  if (!saved.meta.changes) throw new ValidationError(mail.ownerEmail
    ? 'This installation’s mail relay can deliver only to the configured owner.'
    : 'Choose active operators from this workspace.')
  return readReportSchedule(db, workspaceId, viewId, mail)
}

export async function pauseReportSchedule(db: D1Database, workspaceId: string, viewId: string) {
  const result = await db.prepare(`UPDATE saved_report_schedules SET enabled=0,revision=? WHERE view_id=?
    AND EXISTS (SELECT 1 FROM saved_report_views WHERE id=? AND workspace_id=?)`)
    .bind(crypto.randomUUID(), viewId, viewId, workspaceId).run()
  if (!result.meta.changes) throw new NotFoundError('This report schedule is unavailable.')
}
