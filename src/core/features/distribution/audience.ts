import { collectorAdmissionSql, invitationCollectorAdmissionSql, systemCollectorId } from '../collectors'
import { admittedResponseSql } from '../payments/admission'
import { followUpSource } from '../submissions'
import { permittedReply } from './follow-up-email'
import { NotFoundError } from '../../shared/errors'
import { candidateOutcome, currentRecipient, revisionOpen, senderActive } from './eligibility'
import { contactLimits } from './contact-model'

export type AudienceQuery = {
  workspaceId: string; operatorId: string; flowId: string; revisionId: string; after?: string; contactId?: string
}
type Member = {
  contactId: string; contactVersion: string; delivery: string | null; response: string | null
  reminder: string | null; eligibleParticipant: number; canInvite: number; canRemind: number; completed: number
  replyToResponseId: string | null; dueAt: string | null
}

/** One row per known email contact, independent of attempts and answer count.
 * Do not project snapshots, bearer links, answers or provider diagnostics. */
export async function emailAudience(db: D1Database, input: AudienceQuery, excludePrior: boolean, mailAvailable: boolean) {
  const { workspaceId, flowId, revisionId, contactId } = input
  const now = new Date().toISOString()
  const invites = collectorAdmissionSql('?', 'f.id', now, "'invitation'")
  const reminders = invitationCollectorAdmissionSql('p.launch_id', 'f.flowId', now)
  const scope = "FROM flow_revisions r JOIN flows f ON f.id=r.flow_id WHERE f.workspace_id=? AND f.id=? AND r.id=? AND r.state='published'"
  const selection = `WITH publication AS (
    SELECT f.id AS flowId, r.id, r.is_current, f.workspace_id, f.status,
      (f.status IN ('open','closed') AND ${revisionOpen}) AS accepting,
      (f.status='open' AND r.is_current=1 AND r.invitation_reserved_count<? AND ${invites.sql}) AS currentOpen
    ${scope}
  ), audience AS (
    SELECT c.id AS contactId, c.updated_at AS contactVersion, p.delivery_status AS delivery,
      p.response_status AS response, d.status AS reminder, r.id IS NOT NULL AS completed,
      (p.id IS NOT NULL AND p.delivery_status!='bounced' AND c.opted_out_at IS NULL) AS eligibleParticipant,
      (? AND f.accepting AND f.currentOpen AND (${candidateOutcome})='pending') AS canInvite,
      CASE WHEN ? AND f.accepting AND d.status='pending' AND p.token IS NOT NULL AND c.opted_out_at IS NULL
        AND p.delivery_status='sent' AND p.response_status!='completed' AND ${reminders.sql}
        AND ${currentRecipient('f')} AND ${senderActive}
        THEN 1 ELSE 0 END AS canRemind,
      CASE WHEN w.assignee_id=? AND (${followUpSource()}) AND (${permittedReply})
        AND (w.reply_state IS NULL OR w.reply_state IN ('handoff','cancelled'))
        THEN r.id END AS replyToResponseId, w.due_at AS dueAt
    FROM publication f JOIN distribution_contacts c ON c.workspace_id=f.workspace_id
    LEFT JOIN invitation_participants p ON p.revision_id=f.id AND p.contact_id=c.id AND p.workspace_id=f.workspace_id
    LEFT JOIN invitation_launches l ON l.id=p.launch_id
    LEFT JOIN mail_deliveries d ON d.participant_id=p.id AND d.kind='reminder'
    LEFT JOIN responses r ON r.participant_id=p.id AND r.revision_id=f.id AND r.workspace_id=f.workspace_id
      AND r.source='invitation' AND ${admittedResponseSql('r')}
    LEFT JOIN distribution_contacts verified ON verified.workspace_id=r.workspace_id
      AND verified.email=json_extract(r.response_context_json,'$.verifiedEmail')
    LEFT JOIN submission_workflows w ON w.response_id=r.id
    WHERE coalesce(json_extract(l.policy_json,'$.channel'),'email')='email' ${contactId ? 'AND c.id=?' : ''}
  )`
  const identity = [workspaceId, flowId, revisionId]
  const params = [now, contactLimits.participantsPerRevision, systemCollectorId(flowId, 'invitation'), ...invites.params,
    ...identity, Number(mailAvailable), revisionId, revisionId, Number(excludePrior), flowId,
    Number(mailAvailable), ...reminders.params, input.operatorId, ...(contactId ? [contactId] : [])]
  const [published, totals, page] = await db.batch([
    db.prepare(`SELECT r.id ${scope}`).bind(...identity),
    db.prepare(`${selection} SELECT count(delivery) AS invited, count(*) FILTER(WHERE delivery='sent') AS sent,
      count(*) FILTER(WHERE completed) AS completed, count(*) FILTER(WHERE canInvite) AS eligibleToInvite,
      count(*) FILTER(WHERE eligibleParticipant) AS eligibleParticipants,
      count(*) FILTER(WHERE eligibleParticipant AND response!='completed') AS eligibleIncomplete,
      count(*) FILTER(WHERE canRemind) AS eligibleToRemind, count(replyToResponseId) AS needsReply FROM audience`).bind(...params),
    db.prepare(`${selection} SELECT * FROM audience WHERE (delivery IS NOT NULL OR canInvite)
      AND contactId>? ORDER BY contactId LIMIT 51`).bind(...params, input.after ?? ''),
  ])
  if (!published.results.length) throw new NotFoundError('This published revision is not part of your form.')
  const members = (page.results as Member[]).slice(0, 50).map(({ eligibleParticipant, canInvite, canRemind, completed, dueAt, ...row }) => ({
    ...row, eligibleParticipant: Boolean(eligibleParticipant), canInvite: Boolean(canInvite), canRemind: Boolean(canRemind), completed: Boolean(completed),
    dueAt: row.replyToResponseId ? dueAt : null,
  }))
  return { revisionId, counts: totals.results[0], members, next: page.results.length > members.length ? members.at(-1)!.contactId : null }
}
