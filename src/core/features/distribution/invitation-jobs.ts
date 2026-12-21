import type { Agent, Trust } from '../../../base/agent-door/types'
import { followUpAuthority, inviteTool, type RequestActor } from './follow-up-authority'
import { digest } from '../../../base/agent-door/execution'
import { ConflictError, NotFoundError } from '../../shared/errors'
import { followUpSource } from '../submissions'
import { currentRecipient } from './eligibility'
import { contactSchema } from './contact-model'

export type Recipient = { email: string; authorized: true; reminder: boolean; reference: string }

export function newContact(recipient: Recipient) {
  const contact = contactSchema.safeParse({ name: 'Invited recipient', email: recipient.email.trim() })
  if (!contact.success || recipient.authorized !== true) throw new ConflictError('Check the invitation request.')
  return contact.data
}

// Match native email semantics. Never guess that two distinct mailboxes are aliases.
export const fingerprint = (workspaceId: string, email: string) =>
  digest(['Pencil invitation exclusion', workspaceId, email.trim().toLowerCase()])

// Pin the address that is about to disappear in the same transaction as its
// exclusion. A concurrent edit must be reviewed again before removal.
export async function excludeAddress(db: D1Database, workspaceId: string, contactId: string, replacement?: string) {
  const row = await db.prepare('SELECT email FROM distribution_contacts WHERE workspace_id=? AND id=?')
    .bind(workspaceId, contactId).first<{ email: string }>()
  if (!row) throw new NotFoundError('This contact is not in your workspace.')
  const statements = [db.prepare(`SELECT json('Contact changed') WHERE NOT EXISTS(
    SELECT 1 FROM distribution_contacts WHERE workspace_id=? AND id=? AND email=?)`).bind(workspaceId, contactId, row.email)]
  if (row.email !== replacement) statements.push(...await excludeMailbox(db, workspaceId, row.email))
  return statements
}

export async function excludeMailbox(db: D1Database, workspaceId: string, email: string) {
  return [
    db.prepare('INSERT OR IGNORE INTO invitation_exclusions(workspace_id,fingerprint) VALUES(?,?)')
      .bind(workspaceId, await fingerprint(workspaceId, email)),
    db.prepare(`UPDATE agent_door_approvals SET state='rejected',version=version+1
      WHERE state='pending' AND json_extract(saved,'$.tool')='pencil.flows.invite'
      AND lower(trim(json_extract(saved,'$.args.recipient.email')))=lower(trim(?))
      AND json_extract(saved,'$.args.flowId') IN (SELECT id FROM flows WHERE workspace_id=?)`).bind(email, workspaceId),
  ]
}

// Business manager tokens rotate consent on each issue. Other clients must
// retain the original grant. Neither a new pairing nor a new sponsor inherits jobs.
type Delegation = { agent: Agent; clientId?: string; consent?: string }
export async function jobScope(db: D1Database, workspaceId: string, sponsor: string, actor: Delegation,
  flowId: string, revisionId: string, reference: string) {
  const binding = await db.prepare(`SELECT json_extract(b.document,'$.business') AS company,
      CASE WHEN o.is_setup_operator=1 THEN b.owner_id ELSE member.business_id END AS subject
    FROM operators o JOIN bs_settings b ON b.singleton=1 AND b.stopped=0
    JOIN agent_door_state s ON s.id=1 AND json_extract(b.document,'$.business')=json_extract(s.envelope,'$.business')
    LEFT JOIN bs_team member ON member.operator_id=o.id AND member.state IN ('active','invited')
    WHERE o.id=? AND o.workspace_id=?`).bind(sponsor,workspaceId).first<{ company: string; subject: string }>()
  if (!binding?.subject || !actor.clientId || !actor.consent) return null
  return digest(['invitation', workspaceId, binding.company, binding.subject, sponsor, actor.agent.id,
    actor.agent.specialist ?? null, actor.clientId, actor.clientId === 'rer-business' ? null : actor.consent,
    flowId, revisionId, reference])
}

export async function invitationJob(db: D1Database, workspaceId: string, flowId: string, revisionId: string, job: string) {
  const row = await db.prepare(`SELECT d.status AS delivery, m.status AS reminder, r.id AS responseId,
    CASE WHEN r.id IS NOT NULL THEN 'completed'
      WHEN c.opted_out_at IS NOT NULL THEN 'opted-out'
      WHEN NOT ${currentRecipient('v')} OR v.admission_closed_at IS NOT NULL
        OR v.deadline_at<=strftime('%Y-%m-%dT%H:%M:%fZ','now')
        OR d.status IN ('cancelled','failed') OR p.delivery_status='bounced' THEN 'unavailable'
      ELSE 'unfinished' END AS progress
    FROM invitation_launches l JOIN flow_revisions v ON v.id=l.revision_id AND v.state='published'
    JOIN flows f ON f.id=v.flow_id AND f.workspace_id=l.workspace_id
    JOIN invitation_participants p ON p.launch_id=l.id AND p.workspace_id=l.workspace_id AND p.revision_id=v.id
    JOIN distribution_contacts c ON c.id=p.contact_id AND c.workspace_id=l.workspace_id
    JOIN mail_deliveries d ON d.participant_id=p.id AND d.kind='invitation'
    LEFT JOIN mail_deliveries m ON m.participant_id=p.id AND m.kind='reminder'
    LEFT JOIN responses r ON r.participant_id=p.id AND r.workspace_id=l.workspace_id AND r.flow_id=f.id
      AND r.revision_id=v.id AND r.source='invitation' AND ${followUpSource()}
    JOIN agent_door_audit op ON op.id=json_extract(l.policy_json,'$.agentOperation')
    JOIN agent_door_state s ON s.id=1
    WHERE l.workspace_id=? AND f.id=? AND v.id=? AND json_extract(l.policy_json,'$.job')=?
      AND NOT EXISTS(SELECT 1 FROM json_each(s.envelope,'$.revoked.consents') WHERE value=json_extract(op.row,'$.consent'))`)
    .bind(workspaceId, flowId, revisionId, job).first<{delivery: string; reminder: string | null; progress: string; responseId: string | null}>()
  if (!row) throw new NotFoundError('Invitation unavailable.')
  return row
}

export type NewInvitation = { recipient: Recipient; job: string; actor: RequestActor }

// Pin the door's signed authorization to the same form, sponsor and operation
// in both the enrollment transaction and the final native delivery claim.
export async function invitationAuthority(db: D1Database, trust: () => Trust | null,
  operation: string, flowId: string, revisionId: string, sponsor: string, request?: NewInvitation,
  saved?: { workspaceId: string; launchId: string; job: string | null }) {
  const authority = await followUpAuthority(db, trust, operation, request?.actor, inviteTool)
  if (!authority || !await authority.invitation(flowId, revisionId, request?.recipient, saved?.launchId)) return null
  if (saved) {
    const reference = request?.recipient.reference ?? authority.reference
    if (!reference || await jobScope(db, saved.workspaceId, sponsor, authority.delegation, flowId, revisionId, reference) !== saved.job) return null
  }
  return {
    sql: `EXISTS(SELECT 1 FROM flows r CROSS JOIN (SELECT ? AS assignee_id) w WHERE r.id=? AND ${authority.sql})`,
    values: [sponsor, flowId, ...authority.values],
  }
}
