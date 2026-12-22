import type { D1Sql } from '../../../base/import-kit/src/d1/types'
import { ConflictError, ForbiddenError, NotFoundError } from '../../shared/errors'
import { agentAuditDetails, type NativeAgentAttribution } from '../audit'
import { consent, contactScope, email, followUpSource, permission } from './follow-ups'
import type { SupportTicket } from './follow-up-model'
import { storedTicket, supportTicket, supportTicketSql } from './support-ticket'

export type FollowUpScope = { workspaceId: string; operatorId: string; flowId: string; revisionId: string; responseId: string }

const assigned = `r.workspace_id=? AND r.flow_id=? AND r.revision_id=? AND r.id=? AND w.assignee_id=? AND w.due_at IS NOT NULL AND ${followUpSource()}`
const ids = (s: FollowUpScope) => [s.workspaceId, s.flowId, s.revisionId, s.responseId, s.operatorId]
// A link can carry someone else's address, so only questions answered by hand count.
const typed = `FROM response_answers a JOIN flow_steps s ON s.revision_id=r.revision_id AND s.stable_id=a.step_id AND s.question_type='email'
  JOIN flow_revisions v ON v.id=r.revision_id
  WHERE a.response_id=r.id AND json_type(a.value_json)='text' AND trim(json_extract(a.value_json,'$'))!=''
    AND NOT EXISTS(SELECT 1 FROM json_each(v.form_settings_json,'$.prefill') m WHERE json_extract(m.value,'$.stepId')=s.stable_id)`

export type ReplyPermission = 'permitted' | 'not-asked' | 'not-granted' | 'opted-out' | 'no-address' | 'already-emailed' | 'closed'
type Row = { disclose: number; responseId: string | null; responseVersion: string; version: number; closed: number; emailed: number; optedOut: number
  asked: number; granted: number; route: string; routeEmail: string | null; typed: string; support: string | null }

/** The address one respondent gave, for one open item assigned to this operator. Authority and evidence share
 * a snapshot. Declined consent and any opt-out win over an address, wherever it came from. */
export async function readReplyAddress(db: D1Database, scope: FollowUpScope, delegation: D1Sql) {
  const row = await db.prepare(`WITH admission AS (${delegation.sql})
    SELECT admission.disclose, found.* FROM admission LEFT JOIN (
      SELECT r.id AS responseId, r.updated_at AS responseVersion, w.version, w.closed_at IS NOT NULL AS closed,
        COALESCE(w.reply_state IN ('queued','unknown','accepted'),0) AS emailed, ${supportTicketSql} AS support,
        EXISTS(SELECT 1 FROM flow_steps s WHERE s.revision_id=r.revision_id AND s.question_type='consent'
          AND json_extract(s.question_settings_json,'$.purpose')='feedback_follow_up') AS asked,
        ${permission} AS route, ${email} AS routeEmail,
        (SELECT json_group_array(json_object('prompt',s.prompt,'email',trim(json_extract(a.value_json,'$')))) ${typed}) AS typed,
        EXISTS(SELECT 1 FROM distribution_contacts o WHERE o.workspace_id=r.workspace_id AND o.opted_out_at IS NOT NULL
          AND lower(o.email) IN (SELECT lower(trim(json_extract(a.value_json,'$'))) ${typed})) AS optedOut,
        COALESCE((${consent}),0) AS granted
      ${contactScope} JOIN submission_workflows w ON w.response_id=r.id WHERE ${assigned}) found ON 1`)
    .bind(...(delegation.params ?? []), ...ids(scope)).first<Row>()
  if (!row) throw new ForbiddenError('Reply addresses require current owner authority.')
  if (!row.disclose) return null
  if (!row.responseId) throw new NotFoundError('No follow-up assigned to your sponsor for this response. Start or assign it with assign_follow_up first.')
  const answers = JSON.parse(row.typed) as { prompt: string; email: string }[]
  // The invited or verified address keeps Pencil's own stricter rule: it needs an explicit yes.
  const known = row.route === 'permitted' && row.routeEmail ? [{ prompt: null, email: row.routeEmail }] : []
  const addresses = [...answers, ...known.filter(item => !answers.some(a => a.email.toLowerCase() === item.email.toLowerCase()))]
  const reply: ReplyPermission = row.closed ? 'closed' : row.emailed ? 'already-emailed'
    : row.optedOut || row.route === 'opted-out' ? 'opted-out' : row.asked && !row.granted ? 'not-granted'
    : !addresses.length ? 'no-address' : row.asked ? 'permitted' : 'not-asked'
  return { responseId: row.responseId, responseVersion: row.responseVersion, version: row.version, permission: reply,
    addresses: reply === 'permitted' || reply === 'not-asked' ? addresses : [], supportTicket: supportTicket(row.support) }
}

/** Record where a request went. One ticket per item: another reference is refused, and Pencil's own email stays off. */
export async function recordSupportTicket(db: D1Database, scope: FollowUpScope, version: number, ticket: SupportTicket, actor: NativeAgentAttribution) {
  const now = new Date().toISOString()
  const [change] = await db.batch([
    db.prepare(`UPDATE submission_workflows AS w SET reply_state='handoff',reply_reason=?,reply_operation=NULL,reply_due=NULL,reply_at=?,
      version=version+1,updated_at=? WHERE response_id=? AND version=? AND closed_at IS NULL AND contacted_at IS NULL
      AND (reply_state IS NULL OR reply_state IN ('handoff','cancelled','rejected')) AND (${supportTicketSql}) IS NULL
      AND EXISTS(SELECT 1 FROM responses r WHERE r.id=w.response_id AND ${assigned}) RETURNING response_id`)
      .bind(storedTicket(ticket), now, now, scope.responseId, version, ...ids(scope)),
    db.prepare(`INSERT INTO audit_entries(id,workspace_id,kind,actor_operator_id,subject_type,subject_id,details_json,created_at)
      SELECT ?,?,'submission.follow_up_support',?,'response',?,?,? WHERE changes()=1`)
      .bind(crypto.randomUUID(), scope.workspaceId, scope.operatorId, scope.responseId, agentAuditDetails(actor, 'follow-up'), now),
  ])
  if (!change.results.length) throw new ConflictError('Refresh the follow-up. It may be closed, emailed, reassigned or already with support.')
}
