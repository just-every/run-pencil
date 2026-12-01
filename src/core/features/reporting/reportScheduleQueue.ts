import type { SendingWindow } from '../distribution'
import type { ReportCadence, ReportDeliveryStatus } from './savedModel'
import { eligibleReportOperator, nextReportDate } from './reportSchedules'

export type DueReport = SendingWindow & {
  viewId: string; workspaceId: string; cadence: ReportCadence; dueDate: string; revision: string
}

export async function dueReportSchedules(db: D1Database, latestDate: string, afterViewId: string) {
  return (await db.prepare(`SELECT v.id AS viewId,v.workspace_id AS workspaceId,s.cadence,s.next_due_date AS dueDate,s.revision,
      w.time_zone AS timeZone,w.sending_window_start AS sendingWindowStart,w.sending_window_end AS sendingWindowEnd
    FROM saved_report_schedules s JOIN saved_report_views v ON v.id=s.view_id JOIN workspaces w ON w.id=v.workspace_id
    WHERE s.enabled=1 AND s.next_due_date<=? AND v.id>? ORDER BY v.id LIMIT 50`)
    .bind(latestDate, afterViewId).all<DueReport>()).results
}

const operatorJoins = `FROM saved_report_recipients r JOIN saved_report_schedules s ON s.view_id=r.view_id
  JOIN saved_report_views v ON v.id=s.view_id JOIN operators o ON o.id=r.operator_id AND o.workspace_id=v.workspace_id`
const selection = `WHERE s.view_id=? AND s.next_due_date=? AND s.revision=? AND s.enabled=1 AND ${eligibleReportOperator}`

export async function reportRecipients(db: D1Database, due: DueReport) {
  return (await db.prepare(`SELECT o.id ${operatorJoins} ${selection}
    AND NOT EXISTS (SELECT 1 FROM saved_report_deliveries WHERE view_id=s.view_id AND operator_id=o.id AND due_date=s.next_due_date)
    ORDER BY o.id LIMIT 20`).bind(due.viewId, due.dueDate, due.revision).all<{ id: string }>()).results
}

export async function claimReportDelivery(db: D1Database, due: DueReport, operatorId: string, now: string) {
  const id = `report:${crypto.randomUUID()}`
  const claim = await db.prepare(`INSERT OR IGNORE INTO saved_report_deliveries(id,view_id,operator_id,due_date,status,started_at)
    SELECT ?,s.view_id,o.id,s.next_due_date,'sending',? ${operatorJoins} ${selection} AND o.id=?`)
    .bind(id, now, due.viewId, due.dueDate, due.revision, operatorId).run()
  return claim.meta.changes ? id : null
}

export function liveReportRecipient(db: D1Database, due: DueReport, claim: string) {
  return db.prepare(`SELECT o.email,w.time_zone AS timeZone,w.sending_window_start AS sendingWindowStart,w.sending_window_end AS sendingWindowEnd
    ${operatorJoins} JOIN workspaces w ON w.id=v.workspace_id ${selection}
    AND EXISTS (SELECT 1 FROM saved_report_deliveries d WHERE d.id=? AND d.view_id=s.view_id AND d.operator_id=o.id AND d.status='sending')`)
    .bind(due.viewId, due.dueDate, due.revision, claim).first<SendingWindow & { email: string }>()
}

export async function finishReportDelivery(db: D1Database, claim: string, status: Exclude<ReportDeliveryStatus, 'sending'> | 'defer') {
  if (status === 'defer') await db.prepare("DELETE FROM saved_report_deliveries WHERE id=? AND status='sending'").bind(claim).run()
  else await db.prepare("UPDATE saved_report_deliveries SET status=? WHERE id=? AND status='sending'").bind(status, claim).run()
}

export async function advanceReportSchedule(db: D1Database, due: DueReport) {
  // A claim prevents a duplicate and holds this occurrence until transport finishes (or is interrupted).
  await db.prepare(`UPDATE saved_report_schedules SET next_due_date=? WHERE view_id=? AND next_due_date=? AND revision=? AND enabled=1
    AND NOT EXISTS (SELECT 1 ${operatorJoins} ${selection} AND NOT EXISTS (SELECT 1 FROM saved_report_deliveries d
      WHERE d.view_id=s.view_id AND d.operator_id=o.id AND d.due_date=s.next_due_date AND d.status<>'sending'))`)
    .bind(nextReportDate(due.dueDate, due.cadence), due.viewId, due.dueDate, due.revision, due.viewId, due.dueDate, due.revision).run()
}

export async function interruptReportDeliveries(db: D1Database, now: Date) {
  await db.prepare("UPDATE saved_report_deliveries SET status='unknown' WHERE status='sending' AND started_at<?")
    .bind(new Date(now.valueOf() - 5 * 60_000).toISOString()).run()
}
