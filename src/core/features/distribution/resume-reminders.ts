import type { Trust } from '../../../base/agent-door/types'
import type { MailSender } from '../../../base/operator-auth/index.mjs'
import { ConflictError, NotFoundError } from '../../shared/errors'
import { agentAuditDetails, type NativeAgentAttribution } from '../audit'
import { hashResumeValue } from '../resuming'
import { followUpAuthority, reminderTool, type RequestActor } from './follow-up-authority'
import { mailIdentity } from './dispatcher'
import { nextSendingInstant, type SendingWindow } from './schedule'
import { eligible, progress, rows } from './resume-eligibility'
import { ResumeRequests } from './resume-requests'

export const reminderMessage = {
  subject: 'Your requested reminder',
  body: 'You asked for one reminder. Use this private link to continue where you left off. Anyone with it can continue. Please do not forward it.',
} as const
type Scope = { workspaceId: string; includeCheckout: boolean; flowId: string; revisionId: string; requestId: string }
type Item = Omit<Scope, 'workspaceId' | 'includeCheckout'> & {
  kind: 'checkout' | 'form'; version: number; requestedAt: string; expiresAt: string; delivery: string
  progress: string; attemptedAt: string | null; scheduledFor: string | null; reason: string | null
}
const projection = `r.flow_id AS flowId,r.revision_id AS revisionId,r.id AS requestId,r.kind,r.version,
  r.requested_at AS requestedAt,r.expires_at AS expiresAt,r.delivery,r.attempted_at AS attemptedAt,
  CASE WHEN r.delivery='queued' THEN r.due_at END AS scheduledFor,r.reason,(${progress}) AS progress`
const target = 'r.workspace_id=? AND r.flow_id=? AND r.revision_id=? AND r.id=?'
const ids = (s: Scope) => [s.workspaceId, s.flowId, s.revisionId, s.requestId]
const proposal = (item: Item, version: number) => ({ version, kind: item.kind, expiresAt: item.expiresAt, ...reminderMessage })
export type ReminderReview = ReturnType<typeof proposal>
const pending = "id=? AND operation IS ? AND delivery='queued'"

export class ResumeReminders extends ResumeRequests {
  constructor(db: D1Database, secret: string, available: boolean, private readonly sender: MailSender,
    private readonly from: string, private readonly origin: string, private readonly trust: () => Trust | null) {
    super(db, secret, available)
  }

  private present(item: Item) {
    const ready = item.progress === 'unfinished' && item.delivery === 'requested'
    return { ...item, review: ready && this.available ? proposal(item, item.version) : null,
      dependency: ready && !this.available ? 'respondent_email_unavailable' : null }
  }

  async list(workspaceId: string, flowId: string, includeCheckout: boolean, after = '') {
    const page = await this.db.prepare(`SELECT ${projection} ${rows}
      WHERE r.workspace_id=? AND r.flow_id=? AND r.id>? AND (? OR r.kind='form') ORDER BY r.id LIMIT 51`)
      .bind(workspaceId, flowId, after, Number(includeCheckout)).all<Item>()
    return { items: page.results.slice(0, 50).map(item => this.present(item)), next: page.results.length > 50 ? page.results[49].requestId : null }
  }

  async read(scope: Scope) {
    const item = await this.db.prepare(`SELECT ${projection} ${rows} WHERE ${target} AND (? OR r.kind='form')`)
      .bind(...ids(scope), Number(scope.includeCheckout)).first<Item>()
    if (!item) throw new NotFoundError('No such reminder request.')
    return this.present(item)
  }

  // Timer and door transitions share the same one-row audit guard. Erased or
  // already claimed work leaves no second attempt or misleading activity.
  private async change(id: string, statement: D1PreparedStatement, actor?: NativeAgentAttribution) {
    const [change] = await this.db.batch([statement,
      this.db.prepare(`INSERT INTO audit_entries(id,workspace_id,kind,actor_operator_id,subject_type,subject_id,details_json,created_at)
        SELECT ?,workspace_id,'flow.resume_' || CASE delivery WHEN 'unknown' THEN 'attempt' ELSE delivery END,
          ?,'flow',flow_id,?,? FROM resume_reminders WHERE id=? AND changes()=1`)
        .bind(crypto.randomUUID(), actor?.for.id ?? null, agentAuditDetails(actor, 'resume-reminder'), new Date().toISOString(), id),
    ])
    return change.results.length === 1
  }

  async queue(scope: Scope, review: ReminderReview, actor: RequestActor) {
    const authority = await followUpAuthority(this.db, this.trust, actor.operationId, actor, reminderTool)
    if (!this.available || !authority || !await authority.matches(scope, review)) throw new ConflictError('Refresh the reminder authorization.')
    const changed = await this.change(scope.requestId, this.db.prepare(`UPDATE resume_reminders
      SET delivery='queued',operation=?,sponsor_id=?,due_at=?,version=version+1
      WHERE id=? AND delivery='requested' AND version=? AND kind=? AND expires_at=?
        AND EXISTS(SELECT 1 ${rows} CROSS JOIN (SELECT ? AS assignee_id) w
          WHERE ${target} AND ${eligible} AND ${authority.sql}) RETURNING id`)
      .bind(actor.operationId, actor.for.id, new Date().toISOString(), scope.requestId, review.version, review.kind, review.expiresAt,
        actor.for.id, ...ids(scope), ...authority.values), actor)
    if (!changed) throw new ConflictError('Check current permission and refresh the request.')
    return this.read(scope)
  }

  async run() {
    const due = await this.db.prepare(`SELECT id,operation FROM resume_reminders WHERE delivery='queued' AND operation IS NOT NULL
      AND due_at<=? ORDER BY due_at,id LIMIT 50`).bind(new Date().toISOString()).all<{ id: string; operation: string }>()
    for (const { id, operation } of due.results) await this.dispatch(id, operation)
  }

  private async dispatch(id: string, operation: string) {
    const row = await this.db.prepare(`SELECT ${projection},p.email_snapshot AS address,p.opt_out_token AS optOut,f.slug,
      r.sponsor_id AS sponsor,ws.time_zone AS timeZone,ws.sending_window_start AS sendingWindowStart,ws.sending_window_end AS sendingWindowEnd
      ${rows} JOIN workspaces ws ON ws.id=r.workspace_id WHERE r.id=? AND r.delivery='queued' AND r.operation=?`)
      .bind(id, operation).first<Item & SendingWindow & { address: string; optOut: string; sponsor: string; slug: string }>()
    if (!row) return
    const authority = await followUpAuthority(this.db, this.trust, operation, undefined, reminderTool)
    const cancel = (reason: string) => this.change(id, this.db.prepare(`UPDATE resume_reminders
      SET delivery='cancelled',reason=?,version=version+1 WHERE ${pending} RETURNING id`).bind(reason, id, operation))
    if (row.progress !== 'unfinished') return cancel('no_longer_eligible')
    if (!this.available) return cancel('respondent_email_unavailable')
    if (!authority || !await authority.matches(row, proposal(row, row.version - 1))) return cancel('approval_or_authority')
    const now = new Date().toISOString()
    const next = nextSendingInstant(now, row)
    if (next > now) {
      const live = await this.db.prepare(`SELECT 1 FROM resume_reminders r CROSS JOIN (SELECT ? AS assignee_id) w
        WHERE r.id=? AND r.sponsor_id=w.assignee_id AND ${authority.sql}`).bind(row.sponsor, id, ...authority.values).first()
      if (!live) return cancel('approval_or_authority')
      if (next >= row.expiresAt) return cancel('outside_sending_hours')
      await this.db.prepare(`UPDATE resume_reminders SET due_at=? WHERE ${pending}`).bind(next, id, operation).run()
      return
    }

    // A lost result or crash on either side of the provider boundary consumes
    // the attempt. There is no second provider call, even under a new door key.
    const { from, label: sender } = mailIdentity(this.from, authority.senderLabel)
    if (!sender) return cancel('approval_or_authority')
    const token = crypto.randomUUID().replaceAll('-', '') + crypto.randomUUID().replaceAll('-', '')
    const link = new URL('/f/' + encodeURIComponent(row.slug), this.origin)
    link.searchParams.set('resume', token)
    const stop = new URL('/optout/' + row.optOut, this.origin).href
    const claimed = await this.change(id, this.db.prepare(`UPDATE resume_reminders
      SET delivery='unknown',attempted_at=?,version=version+1,token_hash=? WHERE ${pending} AND version=?
      AND EXISTS(SELECT 1 ${rows} JOIN workspaces ws ON ws.id=r.workspace_id CROSS JOIN (SELECT ? AS assignee_id) w
        WHERE r.id=? AND r.sponsor_id=w.assignee_id AND r.flow_id=? AND r.revision_id=? AND r.kind=? AND r.expires_at=?
          AND p.email_snapshot=? AND p.opt_out_token=? AND f.slug=? AND ws.time_zone=? AND ws.sending_window_start=?
          AND ws.sending_window_end=? AND ${eligible} AND ${authority.sql}) RETURNING id`)
      .bind(now, await hashResumeValue(token), id, operation, row.version, row.sponsor, id, row.flowId, row.revisionId,
        row.kind, row.expiresAt, row.address, row.optOut, row.slug, row.timeZone, row.sendingWindowStart, row.sendingWindowEnd, ...authority.values), authority.attribution)
    if (!claimed) return cancel('eligibility_or_authority_changed')
    const label = row.kind === 'form' ? 'Continue your saved form' : 'Return to the existing Stripe checkout'
    let delivery = 'unknown'
    try {
      const outcome = await this.sender.send({ deliveryId: 'resume-reminder:' + id, from, to: [row.address],
        subject: reminderMessage.subject,
        text: `${reminderMessage.body}\n\n${label} before ${row.expiresAt}:\n${link.href}\n\nStop future invitations and reminders: ${stop}\n\nSent by ${sender}`,
        html: `<p>${reminderMessage.body}</p><p><a href="${link.href}">${label}</a> before ${row.expiresAt}.</p><p><a href="${stop}">Stop future invitations and reminders</a></p><p>Sent by ${sender.replaceAll('&', '&amp;')}</p>`,
        headers: { 'Auto-Submitted': 'auto-generated', 'List-Unsubscribe': '<' + stop + '>' } })
      if (outcome.status === 'accepted') delivery = 'accepted'
      if (outcome.status === 'rejected' || outcome.status === 'rate_limited') delivery = 'rejected'
    } catch { /* Unknown is terminal. Do not retain provider diagnostics. */ }
    if (delivery !== 'unknown') await this.change(id, this.db.prepare(`UPDATE resume_reminders SET delivery=?,version=version+1
      WHERE id=? AND operation=? AND delivery='unknown' RETURNING id`).bind(delivery, id, operation), authority.attribution)
  }
}
