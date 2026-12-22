import type { D1Sql } from '../base/import-kit/src/d1/types'
import type { ToolContext } from '../base/agent-door/index.ts'
import { ToolRefusal } from './refusal'

export const attemptScope = 'pencil.orders.read'

// Recheck the signed admission inside the native lookup. A Business manager
// can refresh a token, but neither a revoked consent nor a changed delegation
// can carry an approval forward.
// The original audit points directly to the approval, even on a long history.
export function paymentAccess(ctx: ToolContext, tool = 'pencil.flows.payment_attempt', scope = attemptScope): D1Sql {
  if (ctx.door !== 'mcp' || !ctx.clientId || !ctx.consent || !ctx.scopes.includes(scope)
    || ctx.person.role !== 'owner') throw new ToolRefusal('insufficient_scope')
  // The human approval call stores an acknowledgement only. It must never
  // read a payment into the durable result.
  return { sql: `SELECT ap.state IS NOT 'executing' AS disclose
    FROM agent_door_audit op JOIN agent_door_state s ON s.id=1
    JOIN agent_door_agents a ON a.id=op.agent AND a.revoked=0
    JOIN bs_settings b ON b.singleton=1 AND b.stopped=0 AND b.owner_id IS NOT NULL
    JOIN operators o ON o.id=a.sponsor AND o.is_setup_operator=1
    JOIN operator_auth_links l ON l.operator_id=o.id
    JOIN oa_operators n ON n.id=l.auth_id AND n.status='active' AND n.role='owner'
    LEFT JOIN agent_door_approvals ap ON ap.id=json_extract(op.row,'$.approval.id')
    WHERE op.id=? AND op.agent=? AND o.id=? AND a.specialist IS ?
      AND n.email=json_extract(b.document,'$.email') COLLATE NOCASE
      AND json_extract(b.document,'$.business')=json_extract(s.envelope,'$.business')
      AND json_extract(op.row,'$.tool')=?
      AND json_extract(op.row,'$.sponsor.id')=o.id AND json_extract(op.row,'$.role')=n.role
      AND json_extract(op.row,'$.agent.specialist') IS a.specialist
      AND json_extract(op.row,'$.client_id')=?
      AND (json_extract(op.row,'$.consent')=? OR json_extract(op.row,'$.client_id')='rer-business')
      AND EXISTS (SELECT 1 FROM json_each(op.row,'$.scopes') WHERE value=?)
      AND NOT EXISTS (SELECT 1 FROM json_each(s.envelope,'$.revoked.consents') WHERE value=?)
      AND json_extract(op.row,'$.revision')=json_extract(s.envelope,'$.revision')
      AND s.local_paused=0 AND json_extract(s.envelope,'$.paused')=0 AND json_extract(s.envelope,'$.exp')>unixepoch()
      AND NOT EXISTS (SELECT 1 FROM json_each(s.envelope,'$.revoked.agents') WHERE value=a.id)
      AND NOT EXISTS (SELECT 1 FROM json_each(s.envelope,'$.revoked.consents') WHERE value=json_extract(op.row,'$.consent'))
      AND (json_extract(op.row,'$.decision')='approval')=?
      AND (json_extract(op.row,'$.decision')!='approval' OR (
        json_extract(ap.saved,'$.decision_id')=op.id AND json_extract(ap.saved,'$.expires_at')>?
        AND json_extract(ap.saved,'$.principal.person.version')=n.version
        AND json_extract(ap.saved,'$.principal.person.workspaceId')=o.workspace_id
        AND json_extract(ap.saved,'$.principal.person.pairingRev')=b.rev
        AND json_extract(ap.saved,'$.principal.person.policySeq')=json_extract(s.envelope,'$.seq')
        AND ap.state IN ('executing','executed')))`,
    params: [ctx.operationId, ctx.agent.id, ctx.person.id, ctx.agent.specialist ?? null, tool,
      ctx.clientId, ctx.consent, scope, ctx.consent, Number(!!ctx.approvers.length), new Date(ctx.now()).toISOString()] }
}
