import type { MailSender } from '../../../base/operator-auth/index.mjs'
import type { MailConfiguration } from '../../platform/mail'
import { insideSendingWindow, nextSendingInstant, retryInstant, type SendingWindow } from '../distribution'
import { notificationSenderError } from '../notifications'
import { releasedSubmission } from './read'
import { activeWorkOperator } from './work-policy'
import type { SubmissionWork, WorkMail } from './work-model'

const eligible = `work.state='pending' AND work.armed=1 AND ${releasedSubmission}`
const workJoin = `JOIN submission_work_items work ON work.id=d.work_id
  JOIN responses r ON r.id=work.response_id JOIN workspaces w ON w.id=r.workspace_id`
const hours = 'w.time_zone AS timeZone,w.sending_window_start AS sendingWindowStart,w.sending_window_end AS sendingWindowEnd'
type Due = SendingWindow & { id: string; dueAt: string; availableAt: string }
type Delivery = SendingWindow & {
  email: string | null; kind: WorkMail['kind']; workKind: SubmissionWork['kind']
  workspaceId: string; flowId: string; responseId: string
}
type Claim = { attempts: number; firstAttempt: string }
type Outcome = { status: 'sent' | 'pending' | 'failed' | 'unknown'; reason: string | null; retryAt?: string }

export class SubmissionWorkDispatcher {
  constructor(private db: D1Database, private sender: MailSender, private origin: string, private from: string,
    private configurationFailure: string | null, private mailProvider: MailConfiguration['kind']) {}

  async run(now: string) {
    await this.markInterrupted(now)
    let cursor = { availableAt: '', dueAt: '', id: '' }, attempts = 0
    while (attempts < 100) {
      const due = await this.db.prepare(`SELECT d.id,d.available_at AS availableAt,d.due_at AS dueAt,${hours}
        FROM submission_work_mail d ${workJoin}
        WHERE d.status='pending' AND d.available_at<=? AND (d.last_attempt_at IS NULL OR d.last_attempt_at<?)
          AND ${eligible} AND (d.available_at,d.due_at,d.id)>(?,?,?)
        ORDER BY d.available_at,d.due_at,d.id LIMIT 100`)
        .bind(now, now, cursor.availableAt, cursor.dueAt, cursor.id).all<Due>()
      if (!due.results.length) break
      for (const row of due.results) {
        if (!insideSendingWindow(new Date(now), row)) continue
        const claim = await this.claim(row, now)
        if (!claim) continue
        await this.deliver(row.id, claim, now)
        if (++attempts >= 100) break
      }
      cursor = due.results.at(-1)!
    }
  }

  private claim(row: Due, now: string) {
    return this.db.prepare(`UPDATE submission_work_mail AS d SET status='sending',attempts=attempts+1,
      first_attempt_at=COALESCE(first_attempt_at,?),last_attempt_at=?
      WHERE d.id=? AND d.status='pending' AND d.available_at<=? AND (d.last_attempt_at IS NULL OR d.last_attempt_at<?)
      AND EXISTS(SELECT 1 FROM submission_work_items work JOIN responses r ON r.id=work.response_id
        WHERE work.id=d.work_id AND ${eligible})
      AND NOT EXISTS(SELECT 1 FROM submission_work_mail earlier WHERE earlier.work_id=d.work_id AND (
        earlier.status='sending' OR (earlier.status='pending' AND (earlier.available_at,earlier.due_at)<(d.available_at,d.due_at))))
      RETURNING attempts,first_attempt_at AS firstAttempt`).bind(now, now, row.id, now, now).first<Claim>()
  }

  private async deliver(id: string, claim: Claim, now: string) {
    // Recheck the work, the live recipient and current hours immediately before mail transport.
    const live = await this.db.prepare(`SELECT d.kind,work.kind AS workKind,o.email,r.id AS responseId,
      r.flow_id AS flowId,r.workspace_id AS workspaceId,${hours}
      FROM submission_work_mail d ${workJoin} LEFT JOIN operators o ON o.workspace_id=r.workspace_id AND ${activeWorkOperator}
        AND o.id=CASE d.kind WHEN 'reminder' THEN work.assignee_id ELSE work.escalation_id END
      WHERE d.id=? AND d.status='sending' AND d.attempts=? AND ${eligible}`).bind(id, claim.attempts).first<Delivery>()
    if (!live) return
    const transportTime = new Date()
    if (!insideSendingWindow(transportTime, live)) {
      await this.db.prepare(`UPDATE submission_work_mail SET status='pending',attempts=attempts-1,
        first_attempt_at=CASE WHEN attempts=1 THEN NULL ELSE first_attempt_at END,available_at=?
        WHERE id=? AND status='sending' AND attempts=?`)
        .bind(nextSendingInstant(transportTime.toISOString(), live), id, claim.attempts).run()
      return
    }
    const outcome = await this.send(id, live, claim)
    const statusGuard = "id=? AND attempts=? AND status IN ('sending','cancelled')"
    // Record an in-flight result even if closing the task cancelled its queued retries.
    await this.db.batch([
      this.db.prepare(`INSERT INTO audit_entries(id,workspace_id,kind,subject_type,subject_id,details_json,created_at)
        SELECT ?,w.id,'submission.work_mail','response',r.id,CASE WHEN r.id IS NULL THEN '{}' ELSE ? END,?
        FROM workspaces w LEFT JOIN responses r ON r.id=? AND r.workspace_id=w.id
        WHERE w.id=? AND (r.id IS NULL OR EXISTS(SELECT 1 FROM submission_work_mail WHERE ${statusGuard}))`)
        .bind(crypto.randomUUID(), JSON.stringify({ kind: live.kind, status: outcome.status }), now, live.responseId, live.workspaceId, id, claim.attempts),
      this.db.prepare(`UPDATE submission_work_mail
        SET status=CASE WHEN status='cancelled' AND ?='pending' THEN 'cancelled' ELSE ? END,
          reason=CASE WHEN status='cancelled' AND ?='pending' THEN NULL ELSE ? END,available_at=?
        WHERE ${statusGuard}`)
        .bind(outcome.status, outcome.status, outcome.status, outcome.reason, outcome.retryAt ?? now, id, claim.attempts),
    ])
  }

  private async send(id: string, live: Delivery, claim: Claim): Promise<Outcome> {
    if (!live.email) return { status: 'failed', reason: 'The intended operator is inactive or has no email address.' }
    if (notificationSenderError(this.from, this.mailProvider) || this.configurationFailure || this.mailProvider === 'none') {
      return { status: 'failed', reason: 'Scheduled email is unavailable. Check the installation’s mail settings.' }
    }
    const label = live.workKind === 'approval' ? 'Submission approval' : 'Submission handoff'
    const subject = live.kind === 'escalation' ? `${label} overdue` : `${label} reminder`
    const url = new URL(`/app/flows/${encodeURIComponent(live.flowId)}/inbox`, this.origin)
    url.searchParams.set('submission', live.responseId)
    const text = `${subject}. Sign in to open the submission inbox: ${url.href}\n\nThis is an automated email. Replies are not monitored.`
    const html = `<p>${subject}.</p><p><a href="${url.href}">Sign in to open the submission inbox</a></p><p>This is an automated email. Replies are not monitored.</p>`
    try {
      const result = await this.sender.send({ deliveryId: id, from: this.from, to: [live.email], subject, text, html, headers: { 'Auto-Submitted': 'auto-generated' } })
      if (result.status === 'accepted' || result.status === 'development') return { status: 'sent', reason: null }
      if (result.status === 'rejected') return { status: 'failed', reason: 'The mail provider refused this message.' }
      if (result.status === 'rate_limited') {
        const retryAt = retryInstant(claim.firstAttempt, claim.attempts)
        return retryAt ? { status: 'pending', retryAt, reason: 'The mail provider rate limited this message. A retry is scheduled.' }
          : { status: 'failed', reason: 'The mail provider rate limited this message. Retries were exhausted.' }
      }
    } catch {
      // A transport error may follow acceptance by the mail provider.
    }
    return { status: 'unknown', reason: 'Delivery may have succeeded. Pencil will not resend this message automatically.' }
  }

  private async markInterrupted(now: string) {
    const cutoff = new Date(Date.parse(now) - 300_000).toISOString()
    await this.db.batch([
      this.db.prepare(`INSERT INTO audit_entries(id,workspace_id,kind,subject_type,subject_id,details_json,created_at)
        SELECT lower(hex(randomblob(16))),r.workspace_id,'submission.work_mail','response',r.id,json_object('kind',d.kind,'status','unknown'),?
        FROM submission_work_mail d ${workJoin} WHERE d.status='sending' AND d.last_attempt_at<? AND work.armed=1`).bind(now, cutoff),
      this.db.prepare(`UPDATE submission_work_mail SET status='unknown',reason='The sender was interrupted. Delivery may have succeeded.'
        WHERE status='sending' AND last_attempt_at<? AND EXISTS(SELECT 1 FROM submission_work_items work WHERE work.id=work_id AND work.armed=1)`).bind(cutoff),
    ])
  }
}
