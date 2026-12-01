import { ulid } from 'ulid'
import type { MailSender } from '../../../base/operator-auth/index.mjs'
import { escapeHtml } from './message'
import { scheduledSurveyRows, type SurveyOccurrence } from './surveySchedules'

export async function sendSurveyNotices(db: D1Database, mail: { sender: MailSender; from: string; origin: string }, now: string) {
  await db.prepare(`UPDATE survey_occurrences SET notice_state='unknown' WHERE notice_state='sending' AND notice_claimed_at<?
    AND EXISTS(SELECT 1 FROM survey_schedules s WHERE s.id=schedule_id AND s.armed=1)`)
    .bind(new Date(Date.parse(now) - 5 * 60_000).toISOString()).run()
  const due = await db.prepare(`${scheduledSurveyRows} WHERE o.notice_at<=? AND o.due_at>? AND o.notice_state='pending'
    AND o.state='scheduled' AND s.armed=1 AND s.stopped_at IS NULL ORDER BY o.notice_at,o.id LIMIT 30`).bind(now, now).all<SurveyOccurrence>()
  for (const row of due.results) {
    const claimId = ulid()
    const [claim] = await db.batch([
      db.prepare(`INSERT INTO audit_entries(id,workspace_id,kind,subject_type,subject_id,details_json,created_at)
        SELECT ?,?,'survey.notice.started','survey-occurrence',o.id,'{}',? FROM survey_occurrences o
        JOIN survey_schedules s ON s.id=o.schedule_id WHERE o.id=? AND o.state='scheduled' AND o.notice_state='pending'
        AND s.armed=1 AND s.stopped_at IS NULL`).bind(claimId,row.workspaceId,now,row.occurrenceId),
      db.prepare(`UPDATE survey_occurrences SET notice_state='sending',notice_claimed_at=? WHERE id=?
        AND EXISTS(SELECT 1 FROM audit_entries WHERE id=?)`).bind(now,row.occurrenceId,claimId),
    ])
    if (!claim.meta.changes) continue
    const recipient = await db.prepare(`SELECT op.email FROM operators op JOIN survey_schedules s ON s.operator_id=op.id
      JOIN survey_occurrences o ON o.schedule_id=s.id WHERE o.id=? AND op.workspace_id=?
      AND o.state='scheduled' AND NOT EXISTS(SELECT 1 FROM operator_auth_links l JOIN oa_operators auth ON auth.id=l.auth_id
        WHERE l.operator_id=op.id AND auth.status='inactive')`).bind(row.occurrenceId,row.workspaceId).first<{email:string}>()
    let outcome: 'sent' | 'failed' | 'unknown' = 'failed'
    if (recipient) {
      const when = new Intl.DateTimeFormat('en', {timeZone:row.zone,dateStyle:'full',timeStyle:'short'}).format(new Date(row.dueAt))
      const url = new URL(`/app/flows/${encodeURIComponent(row.flowId)}/builder?panel=share`, mail.origin)
      const summary = `${row.name} for ${row.flowTitle} is scheduled for ${when} (${row.zone}).`
      try {
        const result = await mail.sender.send({deliveryId:`survey-notice:${row.occurrenceId}`, from:mail.from,to:[recipient.email],
          subject:'Upcoming Pencil survey',
          text:`${summary}\n\nReview or skip this occurrence in Pencil: ${url}`,
          html:`<p>${escapeHtml(summary)}</p><p><a href="${escapeHtml(url.href)}">Review or skip this occurrence in Pencil</a></p>`,
          headers:{'Auto-Submitted':'auto-generated'}})
        outcome = result.status === 'accepted' || result.status === 'development' ? 'sent' : result.status === 'uncertain' ? 'unknown' : 'failed'
      } catch { outcome = 'unknown' }
    }
    await db.batch([
      db.prepare("UPDATE survey_occurrences SET notice_state=? WHERE id=? AND notice_state='sending'").bind(outcome,row.occurrenceId),
      db.prepare(`INSERT INTO audit_entries(id,workspace_id,kind,subject_type,subject_id,details_json,created_at)
        SELECT ?,?,'survey.notice','survey-occurrence',id,json_object('status',notice_state),?
        FROM survey_occurrences WHERE id=?`).bind(ulid(),row.workspaceId,now,row.occurrenceId),
    ])
  }
}
