import { unrefundedResponseSql } from '../payments/admission'
import { ConflictError, NotFoundError } from '../../shared/errors'
import { agentAuditDetails, type NativeAgentAttribution } from '../audit'
import type { FollowUpDetail, FollowUpOutcome, FollowUpRule } from './follow-up-model'
import { supportTicket, supportTicketSql } from './support-ticket'

export async function saveFollowUpRule(db: D1Database, workspaceId: string, flowId: string, operatorId: string, rule: FollowUpRule | null,
  change?: { expected: FollowUpRule | null; actor: NativeAgentAttribution }) {
  const expected = change?.expected
  // As in submissionOptions, removing an operator disables their rule even
  // when the metric and threshold are retained by ON DELETE SET NULL.
  const guard = !change ? '' : !expected ? ' AND follow_up_assignee IS NULL'
    : ' AND follow_up_metric=? AND follow_up_threshold=? AND follow_up_hours=? AND follow_up_assignee=?'
  const previous = expected ? [expected.metric, expected.threshold, expected.deadlineHours, expected.assigneeId] : []
  const [saved] = await db.batch([
    db.prepare(`UPDATE flows SET follow_up_metric=?, follow_up_threshold=?, follow_up_hours=?, follow_up_assignee=?
    WHERE workspace_id=? AND id=? AND (? IS NULL OR EXISTS(SELECT 1 FROM operators WHERE id=? AND workspace_id=?))${guard}
    RETURNING id`).bind(rule?.metric ?? null, rule?.threshold ?? null, rule?.deadlineHours ?? null, rule?.assigneeId ?? null,
      workspaceId, flowId, rule?.assigneeId ?? null, rule?.assigneeId ?? null, workspaceId, ...previous),
    db.prepare(`INSERT INTO audit_entries(id,workspace_id,kind,actor_operator_id,subject_type,subject_id,details_json,created_at)
      SELECT ?,?,'submission.follow_up_rule_changed',?,'flow',?,?,? WHERE changes()=1`)
      .bind(crypto.randomUUID(), workspaceId, operatorId, flowId, change ? agentAuditDetails(change.actor, 'follow-up') : '{}', new Date().toISOString()),
  ])
  if (change && !saved.results.length) throw new ConflictError('Refresh the follow-up rule and workspace assignees.')
  if (!saved.results.length) throw new NotFoundError('The form or assignee is unavailable in this workspace.')
}

// Every agent read, guarded write and delayed attempt uses the original
// publication, including when a newer revision has since gone live.
export function followUpSource(cutoff = "strftime('%Y-%m-%dT%H:%M:%fZ','now')", imported = false) {
  return `${unrefundedResponseSql('r')} AND r.source${imported ? '=' : '!='}'imported' AND r.completed_at<=${cutoff} AND r.released_at<=${cutoff}
    AND EXISTS(SELECT 1 FROM flow_revisions v WHERE v.id=r.revision_id AND v.flow_id=r.flow_id AND v.state='published')`
}

// Read the current purpose-bound answer, including respondent edits, and live suppression.
// Identity and addresses come only from the invitation or a verified email.
export const contactScope = `FROM responses r
  LEFT JOIN invitation_participants p ON p.id=r.participant_id AND p.workspace_id=r.workspace_id AND p.revision_id=r.revision_id
  LEFT JOIN distribution_contacts c ON c.id=p.contact_id AND c.workspace_id=r.workspace_id
  LEFT JOIN distribution_contacts verified ON verified.workspace_id=r.workspace_id
    AND verified.email=json_extract(r.response_context_json,'$.verifiedEmail')`
export const email = `CASE WHEN r.participant_id IS NOT NULL THEN
  CASE WHEN c.email=p.email_snapshot COLLATE NOCASE AND p.delivery_status!='bounced' THEN p.email_snapshot END
  ELSE json_extract(r.response_context_json,'$.verifiedEmail') END`
export const consent = `SELECT MIN(CASE WHEN json_extract(a.value_json,'$.accepted')=1 THEN 1 ELSE 0 END)
  FROM response_answers a JOIN flow_steps s ON s.revision_id=r.revision_id AND s.stable_id=a.step_id
  WHERE a.response_id=r.id AND s.question_type='consent' AND json_extract(s.question_settings_json,'$.purpose')='feedback_follow_up'`
export const permission = `CASE
  WHEN r.participant_id IS NULL AND COALESCE(json_extract(r.response_context_json,'$.identityMode'),'anonymous')='anonymous' THEN 'anonymous'
  WHEN c.opted_out_at IS NOT NULL OR verified.opted_out_at IS NOT NULL THEN 'opted-out'
  WHEN COALESCE((${consent}),0)!=1 THEN 'not-granted'
  WHEN (${email}) IS NULL THEN 'no-address'
  ELSE 'permitted' END`

export async function readFollowUp(db: D1Database, workspaceId: string, flowId: string, responseId: string, operatorId: string): Promise<FollowUpDetail | null> {
  const row = await db.prepare(`SELECT metric,score,dueAt,delivery,deliveryReason,deliveryAt,contactedAt,closedAt,outcome,isAssignee,permission,
      CASE WHEN permission='permitted' THEN address END AS contactEmail,support
    FROM (SELECT w.follow_up_metric AS metric,w.follow_up_score AS score,w.due_at AS dueAt,
      w.reply_state AS delivery,w.reply_reason AS deliveryReason,w.reply_at AS deliveryAt,
      w.contacted_at AS contactedAt,w.closed_at AS closedAt,w.outcome,w.assignee_id IS ? AS isAssignee,${supportTicketSql} AS support,
      ${permission} AS permission,${email} AS address ${contactScope}
      JOIN submission_workflows w ON w.response_id=r.id
      WHERE r.workspace_id=? AND r.flow_id=? AND r.id=? AND r.state='released' AND w.due_at IS NOT NULL)`)
    .bind(operatorId, workspaceId, flowId, responseId).first<Omit<FollowUpDetail, 'isAssignee' | 'supportTicket'> & {isAssignee: number; support: string | null}>()
  if (!row) return null
  const { support, ...detail } = row
  return { ...detail, isAssignee: Boolean(row.isAssignee), supportTicket: supportTicket(support) }
}

export async function recordFollowUp(db: D1Database, workspaceId: string, flowId: string, responseId: string, operatorId: string, input: FollowUpOutcome, agent?: { actor: NativeAgentAttribution; revisionId: string }) {
  const now = new Date().toISOString()
  const [result] = await db.batch([
    db.prepare(`UPDATE submission_workflows SET outcome=?, closed_at=?, contacted_at=?,
      reply_state=CASE WHEN reply_state='queued' THEN 'cancelled' ELSE reply_state END,
      reply_reason=CASE WHEN reply_state='queued' THEN 'closed' ELSE reply_reason END, version=version+1, updated_at=?
    WHERE response_id=? AND assignee_id=? AND version=? AND due_at IS NOT NULL AND closed_at IS NULL
      AND EXISTS(SELECT 1 ${contactScope} WHERE r.id=submission_workflows.response_id AND r.workspace_id=? AND r.flow_id=?
        AND r.state='released'
        ${agent ? `AND r.revision_id=? AND ${followUpSource()}` : ''}
        AND (?=0 OR (${permission})='permitted')) RETURNING response_id`)
    .bind(input.outcome, now, input.contacted ? now : null, now, responseId, operatorId, input.version, workspaceId, flowId, ...(agent ? [agent.revisionId] : []), Number(input.contacted)),
    db.prepare(`INSERT INTO audit_entries(id,workspace_id,kind,actor_operator_id,subject_type,subject_id,details_json,created_at)
      SELECT ?,?,'submission.follow_up_closed',?,'response',?,?,? WHERE changes()=1`)
      .bind(crypto.randomUUID(), workspaceId, operatorId, responseId, agentAuditDetails(agent?.actor, 'follow-up'), now),
  ])
  if (!result.results.length) throw new ConflictError('Check the assignment, contact permission and latest outcome before recording this follow-up.')
}
