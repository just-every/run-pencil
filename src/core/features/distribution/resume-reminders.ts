import type { Trust } from '../../../base/agent-door/types'
import type { reminderSender } from '../../platform/mail/production.server'
import { invitationAuthority, jobFilter, reminderScope, type Delegation, type JobScope } from './invitation-jobs'
import { ConflictError, NotFoundError } from '../../shared/errors'
import { agentAuditDetails, type NativeAgentAttribution } from '../audit'
import { hashResumeValue, reminderBearer } from '../resuming'
import { followUpAuthority, reminderTool, type RequestActor } from './follow-up-authority'
import { mailIdentity } from './dispatcher'
import { nextSendingInstant, type SendingWindow } from './schedule'
import { eligible, progress, rows } from './resume-eligibility'
import { ResumeRequests } from './resume-requests'

export const reminderMessage = {
  subject: 'Your requested reminder',
  body: 'You asked for one reminder. Use this private link to continue where you left off. Anyone with it can continue. Please do not forward it.',
} as const
type Manager = NonNullable<Awaited<ReturnType<typeof reminderScope>>>
type Scope = { manager: Manager; workspaceId: string; includeCheckout: boolean; flowId: string; revisionId: string; requestId: string }
type Item = Omit<Scope, 'manager' | 'workspaceId' | 'includeCheckout'> & {
  kind: 'checkout' | 'form'; version: number; requestedAt: string; expiresAt: string; delivery: string
  endedAt: string | null; progress: string; retryAt: string | null; attemptedAt: string | null; scheduledFor: string | null; reason: string | null
}
const projection = `r.flow_id AS flowId,r.revision_id AS revisionId,r.id AS requestId,r.kind,r.version,
  r.requested_at AS requestedAt,r.expires_at AS expiresAt,r.attempted_at AS attemptedAt,
  CASE WHEN r.delivery='rejected' AND r.reason='rate_limited' THEN 'rate_limited' ELSE r.delivery END AS delivery,
  r.retry_at AS retryAt,
  CASE WHEN r.delivery='queued' THEN r.due_at END AS scheduledFor,r.reason,(${progress}) AS progress,NULL AS endedAt`
const visible = "(r.manager_scope IS NULL OR r.manager_scope=?) AND (? OR r.kind='form')"
const target = 'r.workspace_id=? AND r.flow_id=? AND r.revision_id=? AND r.id=?'
const ids = (s: Scope) => [s.workspaceId, s.flowId, s.revisionId, s.requestId]
const proposal = (item: Item, version: number) => ({
  version, kind: item.kind, expiresAt: item.expiresAt, ...reminderMessage,
  ...(item.retryAt ? { retryAt: item.retryAt } : {}),
})
export type ReminderReview = ReturnType<typeof proposal>
// Bind both links and the exact private target from the first submission.
// Only the bearer hash is persisted. Recheck these inputs in the final claim.
const continuation = `json_array(p.id,p.email_snapshot,p.token,p.opt_out_token,sv.delivery_id,sv.token_hash,
  pay.checkout_session_id,pay.checkout_url,pay.return_token_hash)`
export const unavailableReasons = ['archived', 'superseded', 'deadline', 'target', 'closed', 'collector', 'save_replaced', 'checkout_unavailable', 'save_unavailable']
const deliveryReasons = new Set([...unavailableReasons, 'expired', 'suppressed', 'withdrawn', 'rate_limited', 'provider_rejected',
  'authority_revoked', 'unbound_authority', 'rollback', 'no_longer_eligible', 'respondent_email_unavailable',
  'approval_or_authority', 'invitation_authority', 'outside_sending_hours', 'eligibility_or_authority_changed'])
const pending = "id=? AND operation IS ? AND delivery='queued'"

export class ResumeReminders extends ResumeRequests {
  constructor(db: D1Database, secret: string, available: boolean, private readonly sender: ReturnType<typeof reminderSender>,
    private readonly from: string, private readonly origin: string, private readonly trust: () => Trust | null) {
    super(db, secret, available)
  }

  async manager(workspaceId: string, sponsor: string, actor: Delegation) {
    const manager = await reminderScope(this.db, this.trust(), workspaceId, sponsor, actor)
    if (!manager) throw new ConflictError('Check the current company pairing.')
    return manager
  }

  private present(item: Item) {
    const ready = item.progress === 'unfinished' && (item.delivery === 'requested' ||
      item.delivery === 'rate_limited' && item.retryAt !== null && item.retryAt <= new Date().toISOString())
    const unavailableReason = unavailableReasons.includes(item.progress) ? item.progress : null
    return { ...item, reason: item.reason && deliveryReasons.has(item.reason) ? item.reason : null,
      progress: unavailableReason ? 'unavailable' : item.progress, unavailableReason,
      review: ready && this.available ? proposal(item, item.version) : null,
      dependency: ready && !this.available ? 'respondent_email_unavailable' : null }
  }

  async list({ workspaceId, flowId, revisionId, manager, includeCheckout }: Scope, after = '',
    selection?: { sponsor: string; job: JobScope }) {
    const filter = selection && jobFilter(workspaceId, selection.sponsor, selection.job)
    const lookup = filter ? `AND v.id=? AND v.state='published' AND c.id IS NOT NULL AND ${filter.sql}` : ''
    const lookupValues = filter ? [revisionId, ...filter.values] : []
    // Ended form requests participate only in the read page. The write,
    // claim and continuation queries still require the original live row.
    const page = await this.db.prepare(`SELECT ${projection} ${rows}
      WHERE r.workspace_id=? AND r.flow_id=? AND r.id>? AND ${visible} ${lookup}
      UNION ALL
      SELECT f.id,v.id,e.id,'form',e.version,e.requested_at,e.expires_at,e.attempted_at,e.delivery,
        NULL,NULL,coalesce(e.delivery_reason,iif(e.delivery='cancelled',e.reason,NULL)),
        iif(e.withdrawn_at IS NULL,e.reason,'withdrawn'),e.ended_at
      FROM ended_form_reminders e JOIN invitation_participants p ON p.id=e.participant_id
      JOIN invitation_launches l ON l.id=p.launch_id AND l.workspace_id=p.workspace_id AND l.revision_id=p.revision_id
      JOIN flow_revisions v ON v.id=p.revision_id JOIN flows f ON f.id=v.flow_id AND f.workspace_id=p.workspace_id
      JOIN distribution_contacts c ON c.id=p.contact_id AND c.workspace_id=p.workspace_id
      WHERE f.workspace_id=? AND f.id=? AND e.id>? AND p.token IS NOT NULL
        AND (e.manager_scope IS NULL OR e.manager_scope=?) ${lookup}
      ORDER BY requestId LIMIT 51`)
      .bind(workspaceId, flowId, after, manager.digest, Number(includeCheckout), ...lookupValues,
        workspaceId, flowId, after, manager.digest, ...lookupValues).all<Item>()
    return { items: page.results.slice(0, 50).map(item => this.present(item)), next: page.results.length > 50 ? page.results[49].requestId : null }
  }

  async read(scope: Scope) {
    const item = await this.db.prepare(`SELECT ${projection} ${rows} WHERE ${target} AND ${visible}`)
      .bind(...ids(scope), scope.manager.digest, Number(scope.includeCheckout)).first<Item>()
    if (!item) throw new NotFoundError('No such reminder request.')
    return this.present(item)
  }

  // Timer and door transitions share the same one-row audit guard. Erased or
  // already claimed work leaves no second attempt or misleading activity.
  private async change(id: string, statement: D1PreparedStatement, actor?: NativeAgentAttribution) {
    const [change] = await this.db.batch([statement,
      this.db.prepare(`INSERT INTO audit_entries(id,workspace_id,kind,actor_operator_id,subject_type,subject_id,details_json,created_at)
        SELECT ?,workspace_id,'flow.resume_' || CASE WHEN delivery='unknown' THEN 'attempt' WHEN reason='rate_limited' THEN reason ELSE delivery END,
          ?,'flow',flow_id,?,? FROM resume_reminders WHERE id=? AND changes()=1`)
        .bind(crypto.randomUUID(), actor?.for.id ?? null, agentAuditDetails(actor, 'resume-reminder'), new Date().toISOString(), id),
    ])
    return change.results.length === 1
  }

  async queue(scope: Scope, review: ReminderReview, actor: RequestActor) {
    const authority = await followUpAuthority(this.db, this.trust, actor.operationId, actor, reminderTool)
    if (!this.available || !authority || !await authority.matches(scope, review)) throw new ConflictError('Refresh the reminder authorization.')
    const changed = await this.change(scope.requestId, this.db.prepare(`UPDATE resume_reminders
      SET delivery='queued',first_operation=coalesce(first_operation,?),operation=?,manager_scope=?,sponsor_id=?,
          reason=NULL,due_at=?,version=version+1
      WHERE id=? AND version=? AND kind=? AND expires_at=? AND retry_at IS ? AND ${scope.manager.sql}
        AND ((delivery='requested' AND attempted_at IS NULL AND token_hash IS NULL)
          OR (delivery='rejected' AND reason='rate_limited' AND retry_at<=strftime('%Y-%m-%dT%H:%M:%fZ','now')
            AND token_hash IS NOT NULL AND manager_scope=? AND sponsor_id=?))
        AND EXISTS(SELECT 1 ${rows} CROSS JOIN (SELECT ? AS assignee_id) w
          WHERE ${target} AND ${eligible} AND ${authority.sql}) RETURNING id`)
      .bind(actor.operationId, actor.operationId, scope.manager.digest, actor.for.id, new Date().toISOString(),
        scope.requestId, review.version, review.kind, review.expiresAt, review.retryAt ?? null, ...scope.manager.values,
        scope.manager.digest, actor.for.id, actor.for.id, ...ids(scope), ...authority.values), actor)
    if (!changed) throw new ConflictError('Check current permission and refresh the request.')
    return this.read(scope)
  }

  async run() {
    // The native queue can commit before the door finishes recording the
    // receipt. Let overlapping commands finish before checking authority.
    const due = await this.db.prepare(`SELECT id,operation FROM resume_reminders r
      WHERE delivery='queued' AND operation IS NOT NULL AND due_at<=?
        AND NOT EXISTS(SELECT 1 FROM agent_door_audit op JOIN agent_door_calls claim
          ON claim.agent=op.agent AND claim.key=json_extract(op.row,'$.idempotency_key')
          WHERE op.id=r.operation AND claim.decision_id=op.id AND claim.state IN ('running','pending')
            AND r.due_at>strftime('%Y-%m-%dT%H:%M:%fZ','now','-5 minutes'))
      ORDER BY due_at,id LIMIT 50`).bind(new Date().toISOString()).all<{ id: string; operation: string }>()
    for (const { id, operation } of due.results) await this.dispatch(id, operation)
  }

  private async dispatch(id: string, operation: string) {
    const row = await this.db.prepare(`SELECT ${projection},r.workspace_id AS workspaceId,
      json_extract(l.policy_json,'$.job') AS job,json_extract(l.policy_json,'$.agentOperation') AS launchOperation,
      l.id AS launchId,l.actor_operator_id AS inviter,${continuation} AS continuation,
      p.email_snapshot AS address,p.opt_out_token AS optOut,f.slug,
      r.sponsor_id AS sponsor,ws.time_zone AS timeZone,ws.sending_window_start AS sendingWindowStart,ws.sending_window_end AS sendingWindowEnd
      ${rows} JOIN workspaces ws ON ws.id=r.workspace_id WHERE r.id=? AND r.delivery='queued' AND r.operation=?`)
      .bind(id, operation).first<Item & SendingWindow & {
        workspaceId: string; job: string | null; launchOperation: string; launchId: string; inviter: string; continuation: string
        address: string; optOut: string; sponsor: string; slug: string }>()
    if (!row) return
    const authority = await followUpAuthority(this.db, this.trust, operation, undefined, reminderTool)
    const cancel = (reason: string) => this.change(id, this.db.prepare(`UPDATE resume_reminders
      SET delivery='cancelled',retry_at=NULL,reason=?,version=version+1 WHERE ${pending} RETURNING id`).bind(reason, id, operation))
    if (row.progress !== 'unfinished') return cancel(unavailableReasons.includes(row.progress) ? row.progress : 'no_longer_eligible')
    if (!this.available) return cancel('respondent_email_unavailable')
    if (!authority || !await authority.matches(row, proposal(row, row.version - 1))) return cancel('approval_or_authority')
    const manager = await reminderScope(this.db, this.trust(), row.workspaceId, row.sponsor, authority.delegation)
    if (!manager) return cancel('approval_or_authority')
    const invitation = row.job ? await invitationAuthority(this.db, this.trust, row.launchOperation, row.workspaceId,
      row.flowId, row.revisionId, row.inviter, undefined, row) : null
    if (row.job && !invitation) return cancel('invitation_authority')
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

    // Reconstruct the same capability. A changed destination, save, checkout
    // or installation secret must fail the hash comparison before egress.
    const { from, label: sender } = mailIdentity(this.from, authority.senderLabel)
    if (!sender) return cancel('approval_or_authority')
    const link = new URL('/f/' + encodeURIComponent(row.slug), this.origin)
    const token = await reminderBearer(this.secret, id, link.href, row.continuation)
    const hash = await hashResumeValue(token)
    link.searchParams.set('resume', token)
    const stop = new URL('/optout/' + row.optOut, this.origin).href
    const claimed = await this.change(id, this.db.prepare(`UPDATE resume_reminders
      SET delivery='unknown',attempted_at=?,version=version+1,token_hash=?,retry_at=NULL
      WHERE ${pending} AND version=? AND due_at<=? AND manager_scope=? AND ${manager.sql}
      AND ((attempted_at IS NULL AND token_hash IS NULL) OR (retry_at<=? AND token_hash=?))
      ${invitation ? 'AND ' + invitation.sql : ''}
      AND EXISTS(SELECT 1 ${rows} JOIN workspaces ws ON ws.id=r.workspace_id CROSS JOIN (SELECT ? AS assignee_id) w
        WHERE r.id=? AND r.sponsor_id=w.assignee_id AND r.flow_id=? AND r.revision_id=? AND r.kind=? AND r.expires_at=?
          AND l.id=? AND json_extract(l.policy_json,'$.job') IS ? AND json_extract(l.policy_json,'$.agentOperation') IS ?
          AND l.actor_operator_id IS ? AND ${continuation}=?
          AND f.slug=? AND ws.time_zone=? AND ws.sending_window_start=?
          AND ws.sending_window_end=? AND ${eligible} AND ${authority.sql}) RETURNING id`)
      .bind(now, hash, id, operation, row.version, now, manager.digest, ...manager.values, now, hash,
        ...(invitation?.values ?? []), row.sponsor, id, row.flowId, row.revisionId, row.kind, row.expiresAt,
        row.launchId, row.job, row.launchOperation, row.inviter, row.continuation,
        row.slug, row.timeZone, row.sendingWindowStart, row.sendingWindowEnd, ...authority.values), authority.attribution)
    if (!claimed) return cancel('eligibility_or_authority_changed')
    const label = row.kind === 'form' ? 'Continue your saved form' : 'Return to the existing Stripe checkout'
    let delivery = 'unknown'
    let retryAt: string | null = null
    let reason: string | null = null
    try {
      const outcome = await this.sender.send({ deliveryId: 'resume-reminder:' + id, from, to: [row.address],
        subject: reminderMessage.subject,
        text: `${reminderMessage.body}\n\n${label} before ${row.expiresAt}:\n${link.href}\n\nStop future invitations and reminders: ${stop}\n\nSent by ${sender}`,
        html: `<p>${reminderMessage.body}</p><p><a href="${link.href}">${label}</a> before ${row.expiresAt}.</p><p><a href="${stop}">Stop future invitations and reminders</a></p><p>Sent by ${sender.replaceAll('&', '&amp;')}</p>`,
        headers: { 'Auto-Submitted': 'auto-generated', 'List-Unsubscribe': '<' + stop + '>' } })
      if (outcome.status === 'accepted') delivery = 'accepted'
      if (outcome.status === 'rejected') {
        delivery = 'rejected'
        reason = 'provider_rejected'
      }
      if (outcome.status === 'rate_limited') {
        delivery = 'rejected'
        reason = 'rate_limited'
        retryAt = outcome.retryAt
      }
    } catch { /* Unknown is terminal. Do not retain provider diagnostics. */ }
    if (delivery !== 'unknown') await this.change(id, this.db.prepare(`UPDATE resume_reminders SET delivery=?,version=version+1,
      retry_at=CASE WHEN reason IS NULL AND withdrawn_at IS NULL THEN ? END,reason=coalesce(reason,?)
      WHERE id=? AND operation=? AND delivery='unknown' RETURNING id`).bind(delivery, retryAt, reason, id, operation), authority.attribution)
  }
}
