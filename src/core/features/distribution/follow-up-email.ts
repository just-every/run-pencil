import type { Trust } from '../../../base/agent-door/types'
import type { MailSender } from '../../../base/operator-auth/index.mjs'
import { ConflictError, NotFoundError } from '../../shared/errors'
import { agentAuditDetails, type NativeAgentAttribution } from '../audit'
import { contactScope, followUpSource, followUpMessage, followUpPermission, readReplyAddress, recordFollowUp, recordSupportTicket, supportOutcome, supportTicket, supportTicketSql,
  type FollowUpScope, type SupportTicket } from '../submissions'
import type { D1Sql } from '../../../base/import-kit/src/d1/types'
import { followUpAuthority, type RequestActor } from './follow-up-authority'
import { nextSendingInstant, type SendingWindow } from './schedule'

export type ReplyScope = FollowUpScope & { includeNonEmail?: boolean }
export type Review = typeof followUpMessage & {
  version: number; responseVersion: string; contactId: string; contactVersion: string; dueAt: string
}
type DispatchRow = SendingWindow & Pick<ReplyScope, 'flowId' | 'revisionId' | 'responseId'> & Omit<Review, 'subject' | 'body'> & {
  address: string; optOut: string; permitted: number; authorized: number
}
const followUpRows = `${contactScope}
  LEFT JOIN invitation_launches l ON l.id=p.launch_id AND l.workspace_id=r.workspace_id AND l.revision_id=r.revision_id
  JOIN flows f ON f.id=r.flow_id AND f.workspace_id=r.workspace_id
  JOIN submission_workflows w ON w.response_id=r.id`
const emailRoute = `r.source='invitation' AND l.id IS NOT NULL AND coalesce(json_extract(l.policy_json,'$.channel'),'email')='email'`
const released = `${followUpSource()} AND w.due_at IS NOT NULL`
const invitation = `${emailRoute} AND ${released}`
const assigned = `r.workspace_id=? AND r.flow_id=? AND r.revision_id=? AND r.id=? AND w.assignee_id=?`
const scoped = `${assigned} AND ${invitation}`
const ids = (s: ReplyScope) => [s.workspaceId, s.flowId, s.revisionId, s.responseId, s.operatorId]
const replyBlocker = `CASE
  WHEN w.closed_at IS NOT NULL THEN 'closed'
  WHEN w.contacted_at IS NOT NULL THEN 'contact-recorded'
  WHEN (${supportTicketSql}) IS NOT NULL THEN 'support-ticket'
  WHEN f.status NOT IN ('open','closed') THEN 'form-unavailable'
  WHEN w.due_at IS NULL OR w.due_at<=strftime('%Y-%m-%dT%H:%M:%fZ','now') THEN 'deadline-passed'
  WHEN (${followUpPermission})!='permitted' THEN 'permission'
  WHEN NOT (${emailRoute}) THEN 'no-email-invitation'
  WHEN p.token IS NULL OR p.opt_out_token IS NULL OR p.response_status!='completed' THEN 'invitation-unavailable'
  END`
export const permittedReply = `(${replyBlocker}) IS NULL`

const outcomes = {
  accepted: 'Email accepted by the mail service. Delivery unconfirmed.',
  unknown: 'Email outcome unknown. Do not resend.',
  reviewed: 'Reviewed without confirmed contact.',
}

export class FollowUpEmail {
  constructor(private readonly db: D1Database, private readonly sender: MailSender, private readonly from: string,
    private readonly origin: string, private readonly unavailable: string | null,
    private readonly trust: () => Trust | null) {}

  async read(scope: ReplyScope) {
    const row = await this.db.prepare(`SELECT w.version,w.due_at AS dueAt,w.closed_at AS closedAt,w.contacted_at AS contactedAt,
      w.reply_state AS delivery,w.reply_at AS deliveryAt,w.reply_due AS scheduledFor,
      CASE WHEN w.reply_reason IN ('closed','approval_or_authority','permission_or_deadline',
        'external_approval_required','respondent_email_unavailable') THEN w.reply_reason END AS reason,
      c.id AS contactId,c.updated_at AS contactVersion,r.updated_at AS responseVersion,
      (${followUpPermission}) AS permission, (${replyBlocker}) AS blocker,
      ${supportTicketSql} AS support, w.outcome
      ${followUpRows} WHERE ${assigned} AND ${released} AND (? OR (${emailRoute}))`)
      .bind(...ids(scope), Number(Boolean(scope.includeNonEmail))).first<Omit<Review, 'subject' | 'body'> & {
        closedAt: string | null; contactedAt: string | null; delivery: string | null; reason: string | null
        deliveryAt: string | null; scheduledFor: string | null; permission: string; blocker: string | null; support: string | null; outcome: string | null
      }>()
    if (!row) throw new NotFoundError('No assigned follow-up for this response.')
    const { contactId, contactVersion, responseVersion, version, dueAt, blocker, support, outcome, ...status } = row
    const ticket = supportTicket(support)
    // An operator's own wording stays in the inbox. Only fixed closures reach an agent.
    const fixed = [...Object.values(outcomes), ...(ticket ? [supportOutcome(ticket.id)] : [])]
    const recordedOutcome = outcome && fixed.includes(outcome) ? outcome : null
    const reviewBlocker = blocker === 'permission' ? row.permission : blocker ?? (row.delivery === 'handoff' || row.delivery === 'cancelled' ? null : row.delivery)
    const available = !reviewBlocker
    const nextAction = row.closedAt ? 'done' : row.delivery === 'queued' ? 'wait'
      : row.delivery === 'unknown' ? 'reconcile-without-resending' : ticket ? 'check_support_ticket'
      : !available ? 'close_follow_up' : this.unavailable ? 'operator-handoff' : 'send_follow_up'
    return { responseId: scope.responseId, version, dueAt, ...status, supportTicket: ticket, recordedOutcome, reviewBlocker, nextAction,
      inbox: `/app/flows/${scope.flowId}/inbox?followUp=${scope.responseId}`, scheduledFor: row.delivery === 'queued' ? row.scheduledFor : null,
      confirmed: Boolean(row.contactedAt), dependency: available ? this.unavailable : null,
      review: available ? { contactId, contactVersion, responseVersion, version, dueAt, ...followUpMessage } : null }
  }

  async request(scope: ReplyScope, review: Review, actor: RequestActor) {
    if (review.subject !== followUpMessage.subject || review.body !== followUpMessage.body) {
      throw new ConflictError('Refresh the reviewed email wording.')
    }
    const authority = await followUpAuthority(this.db, this.trust, actor.operationId, actor)
    if (!authority || !await authority.matches(scope, review)) throw new ConflictError('Refresh the follow-up authorization.')
    const reason = this.unavailable
    const state = reason ? 'handoff' : 'queued'
    const now = new Date().toISOString()
    const [change] = await this.db.batch([
      this.db.prepare(`UPDATE submission_workflows SET reply_state=?,reply_reason=?,reply_operation=?,reply_due=?,reply_at=?,
        version=version+1,updated_at=? WHERE response_id=? AND version=? AND (reply_state IS NULL OR reply_state IN ('handoff','cancelled'))
        AND EXISTS(SELECT 1 ${followUpRows} WHERE (${scoped}) AND (${permittedReply})
          AND (c.id=? AND c.updated_at=? AND r.updated_at=? AND w.due_at=?) AND ${authority.sql})`)
        .bind(state, reason, reason ? null : actor.operationId, reason ? null : now, now, now, scope.responseId, review.version,
          ...ids(scope), review.contactId, review.contactVersion, review.responseVersion, review.dueAt, ...authority.values),
      this.db.prepare(`INSERT INTO audit_entries(id,workspace_id,kind,actor_operator_id,subject_type,subject_id,details_json,created_at)
        SELECT ?,?,?,?,'response',?,?,? WHERE changes()=1`)
        .bind(crypto.randomUUID(), scope.workspaceId, 'submission.follow_up_' + state, scope.operatorId, scope.responseId,
          agentAuditDetails(actor, 'follow-up'), now),
    ])
    if (!change.meta.changes) throw new ConflictError('Refresh this follow-up and check consent, assignment and deadline.')
    return this.read(scope)
  }

  replyAddress(scope: ReplyScope, delegation: D1Sql) { return readReplyAddress(this.db, scope, delegation) }

  async recordTicket(scope: ReplyScope, version: number, ticket: SupportTicket, actor: NativeAgentAttribution) {
    await recordSupportTicket(this.db, scope, version, ticket, actor)
    return this.read(scope)
  }

  async close(scope: ReplyScope, version: number, actor: NativeAgentAttribution) {
    const current = await this.read(scope)
    if (current.version !== version || current.closedAt || current.delivery === 'queued') {
      throw new ConflictError('Refresh the follow-up and wait for any queued attempt before closing.')
    }
    const outcome = current.supportTicket ? supportOutcome(current.supportTicket.id) : current.delivery === 'accepted' || current.delivery === 'unknown' ? outcomes[current.delivery] : outcomes.reviewed
    await recordFollowUp(this.db, scope.workspaceId, scope.flowId, scope.responseId, scope.operatorId,
      { version, contacted: false, outcome }, { actor, revisionId: scope.revisionId })
    return this.read(scope)
  }

  async run() {
    const due = await this.db.prepare(`SELECT response_id AS id,reply_operation AS operation FROM submission_workflows
      WHERE reply_state='queued' AND reply_due<=? ORDER BY reply_due,response_id LIMIT 50`).bind(new Date().toISOString())
      .all<{ id: string; operation: string | null }>()
    for (const item of due.results) await this.dispatch(item.id, item.operation)
  }

  // A callback that loses a race with erasure or another timer writes no activity.
  private async transition(id: string, statement: D1PreparedStatement) {
    const [change] = await this.db.batch([
      statement,
      this.db.prepare(`INSERT INTO audit_entries(id,workspace_id,kind,subject_type,subject_id,details_json,created_at)
        SELECT ?,r.workspace_id,'submission.follow_up_' || CASE w.reply_state WHEN 'unknown' THEN 'attempt' ELSE w.reply_state END,
          'response',r.id,'{}',w.updated_at
        FROM responses r JOIN submission_workflows w ON w.response_id=r.id WHERE r.id=? AND changes()=1`)
        .bind(crypto.randomUUID(), id),
    ])
    // Reporting triggers also write rows, so use the workflow RETURNING row.
    return change.results.length === 1
  }

  private async dispatch(id: string, operation: string | null) {
    const authority = await followUpAuthority(this.db, this.trust, operation)
    const row = await this.db.prepare(`SELECT ws.time_zone AS timeZone,ws.sending_window_start AS sendingWindowStart,
      ws.sending_window_end AS sendingWindowEnd,p.email_snapshot AS address,p.opt_out_token AS optOut,w.due_at AS dueAt,
      r.flow_id AS flowId,r.revision_id AS revisionId,r.id AS responseId,w.version AS version,
      c.id AS contactId,c.updated_at AS contactVersion,r.updated_at AS responseVersion,
      (${permittedReply}) AS permitted, (${authority?.sql ?? '0'}) AS authorized
      ${followUpRows} JOIN workspaces ws ON ws.id=r.workspace_id WHERE r.id=? AND ${invitation}`)
      .bind(...(authority?.values ?? []), id).first<DispatchRow>()
    const now = new Date().toISOString()
    const pending = "response_id=? AND reply_state='queued' AND reply_operation IS ?"
    const authorized = authority && row?.authorized && await authority.matches(row, {
      version: row.version - 1, contactId: row.contactId, contactVersion: row.contactVersion,
      responseVersion: row.responseVersion, dueAt: row.dueAt, ...followUpMessage,
    })
    if (!row?.permitted || !authorized || this.unavailable) {
      const state = row?.permitted && authorized && this.unavailable ? 'handoff' : 'cancelled'
      const reason = !row?.permitted ? 'permission_or_deadline' : !authorized ? 'approval_or_authority' : this.unavailable
      await this.transition(id, this.db.prepare(`UPDATE submission_workflows SET reply_state=?,reply_reason=?,reply_at=?,updated_at=?,
        version=version+1 WHERE ${pending} RETURNING response_id`).bind(state, reason, now, now, id, operation))
      return
    }
    const next = nextSendingInstant(now, row)
    if (next > now) {
      await this.db.prepare(`UPDATE submission_workflows SET reply_due=? WHERE ${pending}`)
        .bind(next < row.dueAt ? next : row.dueAt, id, operation).run()
      return
    }

    // Consume the single attempt before egress. A crash on either side of
    // send leaves an honest unknown, including when the provider accepted it.
    const claimed = await this.transition(id, this.db.prepare(`UPDATE submission_workflows SET reply_state='unknown',reply_at=?,updated_at=?,version=version+1
      WHERE ${pending} AND EXISTS(SELECT 1 ${followUpRows} JOIN workspaces ws ON ws.id=r.workspace_id
        WHERE (r.id=? AND (${invitation})) AND (${permittedReply}) AND ${authority.sql}
          AND (r.flow_id=? AND r.revision_id=? AND w.version=? AND c.id=? AND c.updated_at=? AND r.updated_at=? AND w.due_at=?)
          AND (p.email_snapshot=? AND p.opt_out_token=? AND ws.time_zone=? AND ws.sending_window_start=? AND ws.sending_window_end=?)) RETURNING response_id`)
      .bind(now, now, id, operation, id, ...authority.values,
        row.flowId, row.revisionId, row.version, row.contactId, row.contactVersion, row.responseVersion, row.dueAt,
        row.address, row.optOut, row.timeZone, row.sendingWindowStart, row.sendingWindowEnd))
    if (!claimed) return
    let delivery: 'unknown' | 'accepted' | 'rejected' = 'unknown'
    try {
      const result = await this.sender.send({ deliveryId: 'follow-up:' + id, from: this.from, to: [row.address],
        subject: followUpMessage.subject, text: followUpMessage.body, html: `<p>${followUpMessage.body}</p>`,
        headers: { 'Auto-Submitted': 'auto-generated', 'List-Unsubscribe': `<${new URL('/optout/' + row.optOut, this.origin).href}>` } })
      if (result.status === 'accepted') delivery = 'accepted'
      if (result.status === 'rejected' || result.status === 'rate_limited') delivery = 'rejected'
    } catch { /* No provider diagnostics, retries or inferred delivery. */ }
    if (delivery !== 'unknown') await this.transition(id, this.db.prepare(`UPDATE submission_workflows SET reply_state=?,updated_at=?,version=version+1
      WHERE response_id=? AND reply_operation=? AND reply_state='unknown' RETURNING response_id`).bind(delivery, new Date().toISOString(), id, operation))
  }
}
