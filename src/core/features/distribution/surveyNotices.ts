import { ulid } from 'ulid'
import type { MailSender } from '../../../base/operator-auth/index.mjs'
import { nextOpening } from '../../shared/civilTime'
import { escapeHtml } from './message'
import { insideSendingWindow, retryInstant, type SendingWindow } from './schedule'
import { scheduledSurveyRows, type SurveyOccurrence } from './surveySchedules'

type Notice = SurveyOccurrence & SendingWindow & { noticeAttempts: number; firstAttempt: string | null }
type NoticeMail = { sender: MailSender; from: string; origin: string }
type NoticeOutcome = { state: 'pending' | 'sent' | 'failed' | 'unknown'; reason: string | null; retryAt?: string }

export async function sendSurveyNotices(db: D1Database, mail: NoticeMail, now: string) {
  await db.prepare(`UPDATE survey_occurrences SET notice_state='unknown',notice_reason='The Worker stopped before recording the delivery outcome.'
    WHERE notice_state='sending' AND notice_claimed_at<?
    AND EXISTS(SELECT 1 FROM survey_schedules s WHERE s.id=schedule_id AND s.armed=1)`)
    .bind(new Date(Date.parse(now) - 5 * 60_000).toISOString()).run()
  const due = await db.prepare(`${scheduledSurveyRows} WHERE o.notice_at<=? AND o.due_at>? AND o.notice_state='pending'
    AND o.state='scheduled' AND s.armed=1 AND s.stopped_at IS NULL ORDER BY o.notice_at,o.id LIMIT 30`).bind(now, now).all<Notice>()

  for (const row of due.results) {
    const sendAt = insideSendingWindow(new Date(now), row) ? now : nextOpening(now, row.timeZone, row.sendingWindowStart).at
    const retryExpired = row.firstAttempt !== null && Date.parse(sendAt) > Date.parse(row.firstAttempt) + 3_600_000
    if (sendAt >= row.dueAt || retryExpired) {
      const reason = retryExpired ? 'The notice retry budget expired.' : 'There was no sending window before this occurrence.'
      await db.prepare(`UPDATE survey_occurrences SET notice_state='failed',notice_reason=?
        WHERE id=? AND state='scheduled' AND notice_state='pending' AND notice_attempts=?`).bind(reason,row.occurrenceId,row.noticeAttempts).run()
      continue
    }
    if (sendAt > now) {
      await db.prepare(`UPDATE survey_occurrences SET notice_at=? WHERE id=? AND state='scheduled'
        AND notice_state='pending' AND notice_attempts=? AND notice_at<=?`).bind(sendAt,row.occurrenceId,row.noticeAttempts,now).run()
      continue
    }

    const claimId = ulid()
    const [claim] = await db.batch([
      db.prepare(`INSERT INTO audit_entries(id,workspace_id,kind,subject_type,subject_id,details_json,created_at)
        SELECT ?,?,'survey.notice.started','survey-occurrence',o.id,json_object('attempt',o.notice_attempts+1),? FROM survey_occurrences o
        JOIN survey_schedules s ON s.id=o.schedule_id WHERE o.id=? AND o.state='scheduled' AND o.notice_state='pending'
        AND o.notice_attempts=? AND o.notice_at<=? AND s.armed=1 AND s.stopped_at IS NULL`)
        .bind(claimId,row.workspaceId,now,row.occurrenceId,row.noticeAttempts,now),
      db.prepare(`UPDATE survey_occurrences SET notice_state='sending',notice_claimed_at=?,notice_attempts=notice_attempts+1,
        notice_first_attempt_at=COALESCE(notice_first_attempt_at,?) WHERE id=? AND EXISTS(SELECT 1 FROM audit_entries WHERE id=?)`)
        .bind(now,now,row.occurrenceId,claimId),
    ])
    if (!claim.meta.changes) continue

    const recipient = await db.prepare(`SELECT op.email FROM operators op JOIN survey_schedules s ON s.operator_id=op.id
      JOIN survey_occurrences o ON o.schedule_id=s.id WHERE o.id=? AND op.workspace_id=?
      AND o.state='scheduled' AND NOT EXISTS(SELECT 1 FROM operator_auth_links l JOIN oa_operators auth ON auth.id=l.auth_id
        WHERE l.operator_id=op.id AND auth.status='inactive')`).bind(row.occurrenceId,row.workspaceId).first<{email:string}>()
    const outcome: NoticeOutcome = recipient ? await deliverNotice(mail, row, recipient.email, now)
      : { state: 'failed', reason: 'The schedule creator is unavailable or the occurrence is no longer upcoming.' }
    const outcomeId = ulid()
    await db.batch([
      db.prepare(`INSERT INTO audit_entries(id,workspace_id,kind,subject_type,subject_id,details_json,created_at)
        SELECT ?,?,'survey.notice','survey-occurrence',id,json_object('status',?,'attempt',notice_attempts),?
        FROM survey_occurrences WHERE id=? AND notice_state='sending' AND notice_claimed_at=?`)
        .bind(outcomeId,row.workspaceId,outcome.state,now,row.occurrenceId,now),
      db.prepare(`UPDATE survey_occurrences SET notice_state=CASE WHEN ?='pending' AND state<>'scheduled' THEN 'cancelled' ELSE ? END,
        notice_reason=?,notice_at=COALESCE(?,notice_at) WHERE id=? AND EXISTS(SELECT 1 FROM audit_entries WHERE id=?)`)
        .bind(outcome.state,outcome.state,outcome.reason,outcome.retryAt ?? null,row.occurrenceId,outcomeId),
    ])
  }
}

async function deliverNotice(mail: NoticeMail, row: Notice, email: string, now: string): Promise<NoticeOutcome> {
  const when = new Intl.DateTimeFormat('en', {timeZone:row.zone,dateStyle:'full',timeStyle:'short'}).format(new Date(row.dueAt))
  const url = new URL(`/app/flows/${encodeURIComponent(row.flowId)}/builder?panel=share`, mail.origin)
  const summary = `${row.name} for ${row.flowTitle} is scheduled for ${when} (${row.zone}).`
  try {
    const result = await mail.sender.send({deliveryId:`survey-notice:${row.occurrenceId}`, from:mail.from,to:[email],
      subject:'Upcoming Pencil survey',
      text:`${summary}\n\nReview or skip this occurrence in Pencil: ${url}`,
      html:`<p>${escapeHtml(summary)}</p><p><a href="${escapeHtml(url.href)}">Review or skip this occurrence in Pencil</a></p>`,
      headers:{'Auto-Submitted':'auto-generated'}})
    if (result.status === 'accepted' || result.status === 'development') return { state:'sent', reason:null }
    if (result.status === 'uncertain') return { state:'unknown', reason:'The mail provider did not confirm delivery.' }
    if (result.status === 'rate_limited') {
      const firstAttempt = row.firstAttempt ?? now
      const nominalRetry = retryInstant(firstAttempt, row.noticeAttempts + 1)
      if (nominalRetry) {
        const next = Math.max(Date.parse(nominalRetry), Date.parse(now) + 60_000)
        const retryAt = new Date(next).toISOString()
        if (retryAt < row.dueAt && next <= Date.parse(firstAttempt) + 3_600_000) return { state:'pending', reason:null, retryAt }
      }
      return { state:'failed', reason:'The mail provider rate limit exhausted the available notice retries.' }
    }
    return { state:'failed', reason:'The mail provider rejected the survey notice.' }
  } catch {
    return { state:'unknown', reason:'The mail sender stopped without confirming delivery.' }
  }
}
