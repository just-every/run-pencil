import { agentAuditDetails, type NativeAgentAttribution } from '../audit'
import type { responses } from '../../platform/db/schema'

export type TestResponseActor = { operatorId: string; agent?: NativeAgentAttribution }

export function testResponseStatements(db: D1Database, response: typeof responses.$inferInsert, actor: TestResponseActor) {
  const insert = db.prepare(`INSERT INTO responses (
    id,workspace_id,flow_id,revision_id,session_id,session_token_hash,idempotency_key,state,
    released_at,completion_milliseconds,completed_at,created_at,updated_at,source,notification_eligible,response_context_json,is_test
  )
  SELECT ?,f.workspace_id,f.id,r.id,?,'',?,'released',?,0,?,?,?,'unknown',0,?,1
  FROM flows f JOIN flow_revisions r ON r.flow_id=f.id
  WHERE f.workspace_id=? AND f.id=? AND f.status IN ('open','closed')
    AND r.id=? AND r.state='published' AND r.is_current=1`).bind(
    response.id, response.sessionId, response.idempotencyKey, response.completedAt, response.completedAt,
    response.createdAt, response.updatedAt, response.contextJson ?? '{}', response.workspaceId, response.flowId, response.revisionId,
  )
  const audit = db.prepare(`INSERT INTO audit_entries (id,workspace_id,kind,actor_operator_id,subject_type,subject_id,details_json,created_at)
    SELECT ?,workspace_id,'flow.test_response_recorded',?,'flow',flow_id,?,? FROM responses WHERE id=?`).bind(
    `test-response-${response.id}`, actor.operatorId, agentAuditDetails(actor.agent, 'test-response'), response.completedAt, response.id,
  )
  return { insert, audit }
}
