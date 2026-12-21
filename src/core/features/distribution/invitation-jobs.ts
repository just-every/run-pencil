import { restoreCheckpoint } from '../../platform/restore/checkpoint'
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
  if (row.email !== replacement) {
    statements.push(...await excludeMailbox(db, workspaceId, row.email))
    // Contact erasure already advances the checkpoint in its own batch.
    if (replacement !== undefined) statements.push(db.prepare(restoreCheckpoint.sql))
  }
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
export type Delegation = { agent: Agent; clientId?: string; consent?: string }
type Binding = { generation: string; subject: string; company: string }
export type JobScope = Binding & { job: string }
const pairing = `SELECT g.generation, json_extract(b.document,'$.business') AS company,
    CASE WHEN o.is_setup_operator=1 THEN b.owner_id ELSE member.business_id END AS subject
  FROM operators o JOIN bs_settings b ON b.singleton=1 AND b.stopped=0
  JOIN invitation_pairing g ON g.singleton=b.singleton
  JOIN agent_door_state s ON s.id=1 AND json_extract(b.document,'$.business')=json_extract(s.envelope,'$.business')
    AND json_extract(b.document,'$.sub')=json_extract(s.envelope,'$.sub')
    AND json_extract(b.document,'$.iss')=json_extract(s.envelope,'$.iss')
    AND json_extract(b.document,'$.aud')=json_extract(s.envelope,'$.aud')
  LEFT JOIN bs_team member ON member.operator_id=o.id AND member.state IN ('active','invited')`

async function delegationBinding(db: D1Database, trust: Trust | null, workspaceId: string, sponsor: string, actor: Delegation) {
  if (!trust || !actor.clientId || !actor.consent) return null
  const binding = await db.prepare(`${pairing} WHERE o.id=? AND o.workspace_id=? AND json_extract(s.envelope,'$.sub')=?
    AND json_extract(s.envelope,'$.iss')=? AND json_extract(s.envelope,'$.aud')=?`)
    .bind(sponsor, workspaceId, trust.installationId, trust.issuer, trust.appOrigin).first<Binding>()
  if (!binding?.subject) return null
  const identity = [workspaceId, binding, sponsor, actor.agent.id,
    actor.agent.specialist ?? null, actor.clientId, actor.clientId === 'rer-business' ? null : actor.consent]
  return { binding, identity }
}

export async function reminderScope(db: D1Database, trust: Trust | null, workspaceId: string, sponsor: string, actor: Delegation) {
  const current = await delegationBinding(db, trust, workspaceId, sponsor, actor)
  if (!current) return null
  return { digest: await digest(['resume-reminders', ...current.identity]), sql: stillPaired,
    values: bindingValues(sponsor, workspaceId, current.binding) }
}

export async function jobScope(db: D1Database, trust: Trust | null, workspaceId: string, sponsor: string, actor: Delegation,
  flowId: string, revisionId: string, reference: string): Promise<JobScope | null> {
  const current = await delegationBinding(db, trust, workspaceId, sponsor, actor)
  if (!current) return null
  const { binding, identity } = current
  const job = await digest(['invitation', ...identity, flowId, revisionId, reference])
  return { ...binding, job }
}

const stillPaired = `EXISTS(SELECT 1 FROM (${pairing} WHERE o.id=? AND o.workspace_id=?)
  WHERE generation=? AND subject=? AND company=?)`
const bindingValues = (sponsor: string, workspaceId: string, binding: Binding) =>
  [sponsor, workspaceId, binding.generation, binding.subject, binding.company]

// Keep the same live authorization in the query that selects a job or its
// explicit reminder requests. A reference alone is never a capability.
export function jobFilter(workspaceId: string, sponsor: string, scope: JobScope) {
  return { sql: `json_extract(l.policy_json,'$.job')=? AND l.actor_operator_id=? AND ${stillPaired}
    AND json_extract(l.policy_json,'$.withdrawn') IS NULL
    AND EXISTS(SELECT 1 FROM agent_door_audit op JOIN agent_door_state s ON s.id=1
      WHERE op.id=json_extract(l.policy_json,'$.agentOperation')
        AND json_extract(op.row,'$.consent') IS NOT NULL AND json_extract(op.row,'$.tombstone') IS NULL
        AND NOT EXISTS(SELECT 1 FROM json_each(s.envelope,'$.revoked.consents') WHERE value=json_extract(op.row,'$.consent')))`,
    values: [scope.job, sponsor, ...bindingValues(sponsor, workspaceId, scope)] }
}

export async function invitationJob(db: D1Database, workspaceId: string, flowId: string, revisionId: string, sponsor: string, scope: JobScope) {
  const filter = jobFilter(workspaceId, sponsor, scope)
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
    WHERE l.workspace_id=? AND f.id=? AND v.id=? AND ${filter.sql}`)
    .bind(workspaceId, flowId, revisionId, ...filter.values).first<{delivery: string; reminder: string | null; progress: string; responseId: string | null}>()
  if (!row) throw new NotFoundError('Invitation unavailable.')
  return row
}

export type NewInvitation = { recipient: Recipient; job: string; actor: RequestActor }

// Pin the door's signed authorization to the same form, sponsor and operation
// in both the enrollment transaction and the final native delivery claim.
export async function invitationAuthority(db: D1Database, trust: () => Trust | null,
  operation: string, workspaceId: string, flowId: string, revisionId: string, sponsor: string, request?: NewInvitation,
  saved?: { workspaceId: string; launchId: string; job: string | null }) {
  const authority = await followUpAuthority(db, trust, operation, request?.actor, inviteTool)
  if (!authority || !await authority.invitation(flowId, revisionId, request?.recipient, saved?.launchId)) return null
  const reference = request?.recipient.reference ?? authority.reference
  if (!reference) return null
  const scope = await jobScope(db, trust(), workspaceId, sponsor, authority.delegation, flowId, revisionId, reference)
  if (!scope || scope.job !== (saved ? saved.job : request?.job)) return null
  return {
    sql: `${stillPaired} AND EXISTS(SELECT 1 FROM flows r CROSS JOIN (SELECT ? AS assignee_id) w WHERE r.id=? AND ${authority.sql})`,
    values: [...bindingValues(sponsor, workspaceId, scope), sponsor, flowId, ...authority.values],
  }
}
