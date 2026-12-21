import type { ApprovalMark, SavedApproval } from '../../../base/agent-door/approvals'
import { type AuditRow, type Evidence, usageToday } from '../../../base/agent-door/audit'
import { verifyJws } from '../../../base/agent-door/credentials'
import type { CallResult, Trust } from '../../../base/agent-door/types'
import { restrictDecision } from '../../../base/agent-door/company-policy'
import { digest } from '../../../base/agent-door/execution'
import { decide } from '../../../base/agent-door/policy/decide'
import { canonical, document_sha256, validateDocument } from '../../../base/agent-door/policy/document'
import type { NativeAgentAttribution } from '../audit'
import { activeSender } from './eligibility'

const followUp = 'pencil.flows.send_follow_up'
export const reminderTool = 'pencil.flows.send_resume_reminder'
export const inviteTool = 'pencil.flows.invite'
type MailTool = typeof followUp | typeof reminderTool | typeof inviteTool
export const followUpClass = { class: 'external', facts: { measure: 1, counterparty: 'known' } } as const
const inviteClass = { class: 'external', facts: { measure: 1, counterparty: 'new' } } as const
const mailClass = (tool: MailTool) => tool === inviteTool ? inviteClass : followUpClass
export type RequestActor = NativeAgentAttribution & {
  operationId: string; idempotencyKey: string | null; consent?: string; clientId?: string
}
type Records = { envelope: string; row: string; evidence: string; digest: string; outcome: string | null; saved: string | null; marks: string | null }

// Reproduce the door's decision with its pre-reservation usage. Recounting
// today's usage here would charge the last allowed recipient twice.
function admitted(row: AuditRow, evidence: Evidence, tool: MailTool) {
  const document = validateDocument(evidence.document)
  const classes = [mailClass(tool)]
  if (!row.agent?.id || !row.sponsor?.id || !row.consent?.trim() || !row.client_id?.trim() || !row.idempotency_key || !row.revision ||
    row.tombstone || row.replay_of || row.operation_id !== row.id || row.tool !== tool ||
    !row.resource || typeof row.resource === 'string' || row.resource.kind !== (tool === followUp ? 'response' : tool === inviteTool ? 'flow' : 'resume-request') ||
    !Array.isArray(row.scopes) || !row.scopes.includes('pencil.audience.write') ||
    canonical(row.company_policy ?? null) !== canonical(evidence.company_policy ?? null) ||
    canonical(row.classes) !== canonical(classes) || canonical(evidence.classes) !== canonical(classes)) return null
  for (const rule of document.rules) {
    const count = evidence.usage[rule.id + ':external']
    if (!Number.isSafeInteger(count) || count < 0) return null
  }
  const policy = decide({ document, revision: row.revision, call: {
    seed: 'pencil', agent: row.agent.id, specialist: row.agent.specialist ?? null, classes,
  }, usageToday: usageToday(evidence.usage) })
  const decision = restrictDecision(policy, evidence.company_policy)
  if (!['autonomous', 'review', 'approval'].includes(decision.result) ||
    row.decision !== decision.result || evidence.result !== decision.result ||
    canonical(row.rules) !== canonical(decision.classes) || canonical(evidence.rules) !== canonical(decision.classes)) return null
  return decision
}

export async function followUpAuthority(db: D1Database, trust: () => Trust | null, operation: string | null, actor?: RequestActor, tool: MailTool = followUp) {
  if (!operation) return null
  const records = await db.prepare(`SELECT s.envelope,op.row,op.evidence,claim.digest,claim.outcome,ap.saved,ap.approvals AS marks
    FROM agent_door_audit op JOIN agent_door_state s ON s.id=1
    JOIN agent_door_calls claim ON claim.agent=op.agent AND claim.key=json_extract(op.row,'$.idempotency_key')
    LEFT JOIN agent_door_approvals ap ON ap.id=json_extract(op.row,'$.approval.id')
    WHERE op.id=? AND json_valid(op.row) AND claim.decision_id=op.id`).bind(operation).first<Records>()
  if (!records?.evidence) return null
  try {
    // A scheduled Worker can reopen paired storage after installation trust
    // was removed or replaced. Recheck the adopted revision with today's keys.
    const current = trust()
    const envelope = JSON.parse(records.envelope)
    if (!current || envelope?.iss !== current.issuer || envelope.aud !== current.appOrigin ||
      envelope.sub !== current.installationId) return null
    const revision = await verifyJws(envelope.revision_signature, 'rer-agent-policy-revision+jwt', current.publicKeys)
    if (!revision || revision.business !== envelope.business || revision.revision !== envelope.revision ||
      revision.document_sha256 !== await document_sha256(envelope.document) ||
      canonical(envelope.document) !== canonical(JSON.parse(records.evidence).document)) return null
    return authority(operation, records, tool, actor)
  } catch { return null } // Incomplete or malformed retained evidence grants nothing.
}

function authority(operation: string, records: Records, tool: MailTool, actor?: RequestActor) {
  const row: AuditRow = JSON.parse(records.row)
  const evidence: Evidence = JSON.parse(records.evidence)
  const decision = admitted(row, evidence, tool)
  if (!decision || row.id !== operation) return null
  const held = decision.result === 'approval'
  const state = actor ? (held ? 'pending' : 'running') : 'done'
  if (row.outcome !== (held ? 'pending' : state) || held !== Boolean(row.approval?.id)) return null
  if (actor && (actor.agent.id !== row.agent.id || actor.for.id !== row.sponsor.id || actor.consent !== row.consent ||
    actor.clientId !== row.client_id || actor.idempotencyKey !== row.idempotency_key || held !== Boolean(actor.approvers.length))) return null

  // Pin the validated records in the same statement that queues or consumes
  // the attempt. The adopted document must still match even at equal revision.
  const checks = [activeSender('?', 'w.assignee_id', tool, `
    AND (op.row=? AND op.evidence=? AND json_extract(op.row,'$.agent.id')=a.id AND json_extract(op.row,'$.agent.specialist') IS a.specialist)
    AND (json_extract(op.row,'$.role')=o.role AND json_extract(op.row,'$.sponsor.id')=w.assignee_id AND json_extract(op.row,'$.resource.id')=r.id)
    AND (s.envelope=?
      AND json_extract(b.document,'$.business')=json_extract(s.envelope,'$.business'))
    AND EXISTS(SELECT 1 FROM operators sponsor WHERE sponsor.id=w.assignee_id AND sponsor.workspace_id=r.workspace_id
      AND ((sponsor.is_setup_operator=1 AND o.role='owner' AND json_extract(b.document,'$.email')=o.email COLLATE NOCASE)
        OR EXISTS(SELECT 1 FROM bs_team member WHERE member.operator_id=sponsor.id AND member.state IN ('active','invited')
          AND member.business_id IS NOT NULL AND member.email=o.email COLLATE NOCASE)))`),
    `EXISTS(SELECT 1 FROM agent_door_calls WHERE agent=? AND key=? AND decision_id=? AND digest=? AND state=? AND outcome IS ?
      ${actor ? '' : 'AND expires_at>unixepoch()*1000'})`]
  const values: (string | null)[] = [operation, records.row, records.evidence, records.envelope,
    row.agent.id, row.idempotency_key, operation, records.digest, state, records.outcome]

  // A held call stays pending in the first audit. Its separate execution
  // owns the reservation. The review feed is written after the native write.
  const call: CallResult | null = records.outcome ? JSON.parse(records.outcome) : null
  const result = call?.result as { delivery: string; responseId?: string; requestId?: string; version: number } | undefined
  if (!actor) {
    if (call?.outcome !== 'done' || call.decision?.id !== operation || call.decision.disposition !== row.decision ||
      call.decision.revision !== row.revision || (tool === inviteTool ? !result : result?.delivery !== 'queued') ||
      canonical(call.decision.classes) !== canonical([{ ...decision.classes[0], facts: mailClass(tool).facts }])) return null
    if (decision.result === 'review') {
      if (!row.review?.id || call.review?.id !== row.review.id) return null
      checks.push(`EXISTS(SELECT 1 FROM agent_door_reviews WHERE id=? AND json_extract(saved,'$.decision_id')=?
        AND json_extract(saved,'$.tool')=? AND json_extract(saved,'$.summary.nativeTarget.id')=r.id)`)
      values.push(row.review.id, operation, tool)
    }
  }
  if (!held || !actor) {
    const reservation = held ? call?.execution_id : operation
    if (!reservation) return null
    checks.push(`EXISTS(SELECT 1 FROM agent_door_usage WHERE decision_id=? AND seed='pencil' AND agent=? AND specialist IS ? AND classes=?)`)
    values.push(reservation, row.agent.id, row.agent.specialist ?? null, JSON.stringify(row.classes))
  }

  let proposal: SavedApproval | undefined
  let approvers: { id: string }[] = []
  if (held) {
    const approvalId = row.approval?.id
    if (!approvalId || !records.saved || !records.marks || call?.approval?.id !== approvalId) return null
    proposal = JSON.parse(records.saved) as SavedApproval
    const marks: ApprovalMark[] = JSON.parse(records.marks)
    approvers = [...new Set(marks.map(mark => mark.person))].map(id => ({ id }))
    const approvedBy = actor ? actor.approvers.map(person => person.id) : call.receipt?.approved_by
    if (canonical(approvers.map(person => person.id)) !== canonical(approvedBy) ||
      proposal.expires_at !== call.approval.expires_at || proposal.principal.person.id !== row.sponsor.id ||
      proposal.principal.agent.id !== row.agent.id || proposal.decision_id !== operation || proposal.tool !== tool || proposal.digest !== records.digest ||
      proposal.revision !== row.revision || proposal.principal.consent !== row.consent ||
      canonical(proposal.evidence.document) !== canonical(evidence.document) ||
      canonical(proposal.approvers) !== canonical(decision.approvers) ||
      !decision.approvers?.every(ref => marks.some(mark => mark.ref === ref))) return null
    checks.push(`EXISTS(SELECT 1 FROM agent_door_approvals ap
      JOIN operator_auth_links link ON link.operator_id=w.assignee_id JOIN oa_operators o ON o.id=link.auth_id
      WHERE (ap.id=? AND ap.saved=? AND ap.approvals=? AND ap.state=? AND ap.result IS ?)
        AND json_extract(ap.saved,'$.principal.person.email')=o.email COLLATE NOCASE
        ${tool === inviteTool && !actor ? '' : "AND json_extract(ap.saved,'$.expires_at')>strftime('%Y-%m-%dT%H:%M:%fZ','now')"})`)
    values.push(approvalId, records.saved, records.marks, actor ? 'executing' : 'executed', actor ? null : records.outcome)
    // The pinned marks must still resolve as they did in the door. Keep
    // this independent of the approval join to stay within D1's depth limit.
    checks.push(`NOT EXISTS (SELECT 1 FROM json_each(?) mark
      LEFT JOIN operators person ON person.id=json_extract(mark.value,'$.person') AND person.workspace_id=r.workspace_id
      LEFT JOIN operator_auth_links al ON al.operator_id=person.id
      LEFT JOIN oa_operators ao ON ao.id=al.auth_id
      LEFT JOIN bs_settings settings ON settings.singleton=1
      LEFT JOIN bs_team member ON member.operator_id=person.id AND member.state IN ('active','invited') AND member.business_id IS NOT NULL
      WHERE ao.status IS NOT 'active' OR (CASE
        WHEN json_extract(mark.value,'$.ref')='sponsor' THEN person.id=w.assignee_id
        WHEN person.is_setup_operator=1 AND ao.role='owner'
          THEN json_extract(mark.value,'$.ref') IN ('role:owner','person:' || settings.owner_id)
        WHEN json_extract(mark.value,'$.ref')='role:editor' THEN member.business_role='admin'
        ELSE json_extract(mark.value,'$.ref')='person:' || member.business_id END) IS NOT 1)`)
    values.push(records.marks)
    if (!actor) {
      if (!call.execution_id) return null
      checks.push(`EXISTS(SELECT 1 FROM agent_door_audit WHERE id=? AND agent=? AND json_extract(row,'$.operation_id')=?
        AND json_extract(row,'$.approval.id')=? AND json_extract(row,'$.outcome')='done'
        AND json_extract(evidence,'$.document')=json_extract(?,'$.document'))`)
      values.push(call.execution_id, row.agent.id, operation, approvalId, records.evidence)
    }
  }

  return {
    sql: '(' + checks.join(' AND ') + ')', values,
    senderLabel: row.label,
    reference: (call?.result as { reference?: string } | undefined)?.reference,
    delegation: { agent: row.agent, clientId: row.client_id ?? undefined, consent: row.consent ?? undefined },
    attribution: { agent: row.agent, for: row.sponsor, approvers },
    // For invitations r is the form and w is the sponsor. Check the exact
    // private input at creation and the durable launch receipt on timer runs.
    async invitation(flowId: string, revisionId: string, recipient: unknown, launchId?: string) {
      if (tool !== inviteTool) return false
      if (!actor) {
        const receipt = call?.result as { launchId?: string; revisionId?: string; invited?: number }
        return receipt?.launchId === launchId && receipt.revisionId === revisionId && receipt.invited === 1
      }
      const args = { flowId, revisionId, recipient }
      if (proposal && canonical(proposal.args) !== canonical(args)) return false
      const hash = (guard: object) => digest({ name: tool, arguments: { ...args, idempotency_key: row.idempotency_key, ...guard }, client_id: row.client_id })
      return records.digest === await hash({ expected_revision: revisionId }) || records.digest === await hash({})
    },
    // The door hashes declared arguments, including an optional revision guard.
    async matches<T extends { version: number }>(scope: { flowId: string; revisionId: string } & ({ responseId: string } | { requestId: string }), review: T) {
      const { flowId, revisionId } = scope
      if (tool === reminderTool && 'kind' in review && review.kind === 'checkout'
        && (row.role !== 'owner' || !row.scopes.includes('pencil.payments.read'))) return false
      const key = tool === followUp ? 'responseId' : 'requestId'
      const id = 'responseId' in scope ? scope.responseId : scope.requestId
      const args = { flowId, revisionId, [key]: id, review }
      if (proposal && canonical(proposal.args) !== canonical(args)) return false
      if (!actor && (result?.[key] !== id || result.version !== review.version + 1)) return false
      const hash = (guard: object) => digest({ name: tool, arguments: { ...args, idempotency_key: row.idempotency_key, ...guard }, client_id: row.client_id })
      return records.digest === await hash({ expected_revision: review.version }) || records.digest === await hash({})
    },
  }
}
