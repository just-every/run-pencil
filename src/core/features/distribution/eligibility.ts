import { admittedResponseSql } from '../payments/admission'

// Shared by the launch snapshot and the manager's live selection (contact c).
export const candidateOutcome = `CASE
  WHEN c.opted_out_at IS NOT NULL THEN 'optedOut' WHEN length(trim(c.email))=0 THEN 'noAddress'
  WHEN EXISTS(SELECT 1 FROM invitation_participants WHERE revision_id=? AND contact_id=c.id)
    OR EXISTS(SELECT 1 FROM invitation_candidates x JOIN invitation_launches l ON l.id=x.launch_id
      WHERE l.revision_id=? AND x.contact_id=c.id AND x.outcome IN ('pending','invited')) THEN 'alreadyInvited'
  WHEN ?=1 AND EXISTS(SELECT 1 FROM invitation_participants p JOIN flow_revisions r ON r.id=p.revision_id
    WHERE r.flow_id=? AND p.contact_id=c.id) THEN 'policyExcluded' ELSE 'pending' END`

export const revisionOpen = `r.admission_closed_at IS NULL AND (r.deadline_at IS NULL OR r.deadline_at>?)
  AND (r.target_completed_responses IS NULL OR (SELECT count(*) FROM responses admitted
    WHERE admitted.revision_id=r.id AND ${admittedResponseSql('admitted')})<r.target_completed_responses)`

// Agent-originated mail, including delayed reminders, stops with its sponsor,
// grant or Business. Operator launches have no agent in the saved policy.
export function activeSender(operation: string, sponsor: string, tool: string, extra = '') {
  return `EXISTS(
  SELECT 1 FROM agent_door_audit op JOIN agent_door_agents a ON a.id=op.agent AND a.sponsor=${sponsor}
  JOIN agent_door_state s ON s.id=1
  JOIN operator_auth_links link ON link.operator_id=${sponsor}
  JOIN oa_operators o ON o.id=link.auth_id AND o.status='active'
  JOIN bs_settings b ON b.singleton=1 AND b.stopped=0 AND b.owner_id IS NOT NULL
  WHERE op.id=${operation} AND a.revoked=0
    AND json_extract(op.row,'$.tool')='${tool}'
    AND json_extract(op.row,'$.revision')=json_extract(s.envelope,'$.revision')
    AND s.local_paused=0 AND json_extract(s.envelope,'$.paused')=0
    AND json_extract(s.envelope,'$.document') IS NOT NULL
    AND json_extract(s.envelope,'$.exp')>unixepoch()
    AND NOT EXISTS(SELECT 1 FROM json_each(s.envelope,'$.revoked.agents') WHERE value=a.id)
    AND NOT EXISTS(SELECT 1 FROM json_each(s.envelope,'$.revoked.consents') WHERE value=json_extract(op.row,'$.consent'))
  ${extra}
)`
}

const invitationOperation = "json_extract(l.policy_json,'$.agentOperation')"
export const senderActive = `(${invitationOperation} IS NULL OR ${activeSender(invitationOperation, 'l.actor_operator_id', 'pencil.flows.invite')})`

// Only new-recipient jobs bind reminders to an unchanged directory entry and the current publication.
export const currentRecipient = (revision: 'r' | 'f' | 'v') => `(json_extract(l.policy_json,'$.job') IS NULL OR
  (json_extract(l.policy_json,'$.withdrawn') IS NULL AND ${revision}.is_current=1 AND f.status='open' AND c.workspace_id=l.workspace_id AND c.email=p.email_snapshot
    AND c.updated_at=json_extract(l.policy_json,'$.contactVersion')))`
