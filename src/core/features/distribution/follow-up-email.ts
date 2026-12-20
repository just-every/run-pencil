import type { Trust } from '../../../base/agent-door/types'
import type { MailSender } from '../../../base/operator-auth/index.mjs'
import { ConflictError, NotFoundError } from '../../shared/errors'
import { agentAuditDetails, type NativeAgentAttribution } from '../audit'
import { admittedResponseSql } from '../payments/admission'
import { contactScope, followUpMessage, followUpPermission, recordFollowUp } from '../submissions'
import { followUpAuthority, type RequestActor } from './follow-up-authority'
import { nextSendingInstant, type SendingWindow } from './schedule'

export type ReplyScope = { workspaceId: string; operatorId: string; flowId: string; revisionId: string; responseId: string }
export type Review = typeof followUpMessage & {
  version: number; responseVersion: string; contactId: string; contactVersion: string; dueAt: string
}
type DispatchRow = SendingWindow & Pick<ReplyScope, 'flowId' | 'revisionId' | 'responseId'> & Omit<Review, 'subject' | 'body'> & {
  address: string; optOut: string; permitted: number; authorized: number
}
const followUpRows = `${contactScope}
  JOIN invitation_launches l ON l.id=p.launch_id
  JOIN flows f ON f.id=r.flow_id AND f.workspace_id=r.workspace_id
  JOIN submission_workflows w ON w.response_id=r.id`
const invitation = `r.source='invitation' AND ${admittedResponseSql('r')}
  AND coalesce(json_extract(l.policy_json,'$.channel'),'email')='email' AND w.due_at IS NOT NULL`
const scoped = `r.workspace_id=? AND r.flow_id=? AND r.revision_id=? AND r.id=? AND w.assignee_id=? AND ${invitation}`
const ids = (s: ReplyScope) => [s.workspaceId, s.flowId, s.revisionId, s.responseId, s.operatorId]
export const permittedReply = `w.closed_at IS NULL AND w.contacted_at IS NULL AND f.status IN ('open','closed')
  AND p.token IS NOT NULL AND p.opt_out_token IS NOT NULL AND p.response_status='completed'
  AND w.due_at>strftime('%Y-%m-%dT%H:%M:%fZ','now') AND (${followUpPermission})='permitted'`

export class FollowUpEmail {
  constructor(private readonly db: D1Database, private readonly sender: MailSender, private readonly from: string,
    private readonly origin: string, private readonly unavailable: string | null,
    private readonly trust: () => Trust | null) {}

  async read(scope: ReplyScope) {
    const row = await this.db.prepare(`SELECT w.version,w.due_at AS dueAt,w.closed_at AS closedAt,w.contacted_at AS contactedAt,
      w.reply_state AS delivery,w.reply_reason AS reason,w.reply_at AS deliveryAt,w.reply_due AS scheduledFor,
      c.id AS contactId,c.updated_at AS contactVersion,r.updated_at AS responseVersion,
      (${followUpPermission}) AS permission, (${permittedReply}) AS eligible
      ${followUpRows} WHERE ${scoped}`).bind(...ids(scope)).first<Omit<Review, 'subject' | 'body'> & {
        closedAt: string | null; contactedAt: string | null; delivery: string | null; reason: string | null
        deliveryAt: string | null; scheduledFor: string | null; permission: string; eligible: number
      }>()
    if (!row) throw new NotFoundError('No assigned email follow-up for this response.')
    const { contactId, contactVersion, responseVersion, version, dueAt, eligible, ...status } = row
    const available = Boolean(eligible) && (!row.delivery || row.delivery === 'handoff' || row.delivery === 'cancelled')
    return { responseId: scope.responseId, version, dueAt, ...status,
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

  async close(scope: ReplyScope, version: number, actor: NativeAgentAttribution) {
    const current = await this.read(scope)
    if (current.version !== version || current.closedAt || current.delivery === 'queued') {
      throw new ConflictError('Refresh the follow-up and wait for any queued attempt before closing.')
    }
    const outcome = current.delivery === 'accepted' ? 'Email accepted by the mail service. Delivery unconfirmed.'
      : current.delivery === 'unknown' ? 'Email outcome unknown. Do not resend.' : 'Reviewed without confirmed contact.'
    await recordFollowUp(this.db, scope.workspaceId, scope.flowId, scope.responseId, scope.operatorId,
      { version, contacted: false, outcome }, actor)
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
