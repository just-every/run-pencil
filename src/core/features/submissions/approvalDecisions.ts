import { ConflictError, NotFoundError } from '../../shared/errors'
import { approvalResponseVersion, currentApproval, readyApproval } from './approvalAccess'
import { validApprovalGrant } from './approvalLinks'
import type { ApprovalDecisionInput, ApprovalStep, PriorApproval, SubmissionApprovals } from './approvalModel'
import type { ApprovalScope } from './approvalPlan'
import { releasedSubmission } from './read'

export async function readSubmissionApprovals(db: D1Database, scope: ApprovalScope, responseId: string): Promise<SubmissionApprovals> {
  const row = await db.prepare(`SELECT (
      SELECT json_group_array(json_object('id',s.id,'stage',s.stage,'operatorId',o.id,
        'reviewer',COALESCE(s.external_name,o.display_name,'Former operator'),'external',s.external_name IS NOT NULL,
        'decision',s.decision,'comment',s.comment,'decidedAt',s.decided_at) ORDER BY s.stage,s.position)
      FROM submission_approval_steps s LEFT JOIN operators o ON o.id=s.reviewer_operator_id AND o.workspace_id=r.workspace_id
      WHERE ${currentApproval}
    ) AS stepsJson, (
      SELECT json_group_array(json_object('id',id,'version',version,'reviewer',reviewer,'decision',decision,'comment',comment,'decidedAt',decidedAt))
      FROM (
        SELECT s.id,s.response_version AS version,COALESCE(s.external_name,o.display_name,'Former operator') AS reviewer,
          s.decision,s.comment,s.decided_at AS decidedAt
        FROM submission_approval_steps s LEFT JOIN operators o ON o.id=s.reviewer_operator_id AND o.workspace_id=r.workspace_id
        WHERE s.response_id=r.id AND s.response_version<${approvalResponseVersion} AND s.decision IS NOT NULL
        ORDER BY s.response_version DESC,s.stage,s.position LIMIT 50
      )
    ) AS priorJson FROM responses r WHERE r.id=? AND r.workspace_id=? AND r.flow_id=? AND ${releasedSubmission}`)
    .bind(responseId, scope.workspaceId, scope.flowId).first<{ stepsJson: string; priorJson: string }>()
  if (!row) throw new NotFoundError('This submission is not in the form.')
  type StoredStep = Pick<ApprovalStep, 'id' | 'stage' | 'reviewer' | 'decision' | 'comment' | 'decidedAt'> & { operatorId: string | null; external: number }
  const steps = JSON.parse(row.stepsJson) as StoredStep[]
  const priorDecisions = JSON.parse(row.priorJson) as PriorApproval[]
  if (!steps.length) return { status: 'not_routed', steps: [], priorDecisions }
  const stopped = steps.find(step => step.decision === 'rejected' || step.decision === 'changes_requested')?.decision
  const currentStage = steps.find(step => !step.decision)?.stage
  return {
    priorDecisions,
    status: stopped ?? (currentStage === undefined ? 'approved' : 'pending'),
    steps: steps.map(({ operatorId, external, ...step }) => {
      const state = step.decision ? 'decided' : stopped ? 'closed' : !external && !operatorId ? 'unassigned' : step.stage === currentStage ? 'ready' : 'waiting'
      return { ...step, state, canDecide: state === 'ready' && operatorId === scope.operatorId, canShare: state === 'ready' && Boolean(external) }
    }),
  }
}

export async function reassignApproval(db: D1Database, scope: ApprovalScope, responseId: string, stepId: string, operatorId: string) {
  // Match only an outstanding step whose reviewer has been removed. An active
  // assignment or a recorded decision cannot be taken over.
  const auditId = crypto.randomUUID()
  const now = new Date().toISOString()
  const [updated] = await db.batch([
    db.prepare(`INSERT INTO audit_entries(id,workspace_id,kind,actor_operator_id,subject_type,subject_id,details_json,created_at)
      SELECT ?,r.workspace_id,'submission.approval_reassigned',?,'response',r.id,'{}',?
      FROM submission_approval_steps s JOIN responses r ON r.id=s.response_id
      WHERE s.id=? AND r.id=? AND r.workspace_id=? AND r.flow_id=? AND ${currentApproval}
        AND s.decision IS NULL AND s.external_name IS NULL AND s.reviewer_operator_id IS NULL
        AND NOT EXISTS(SELECT 1 FROM submission_approval_steps other WHERE other.response_id=r.id
          AND other.response_version=s.response_version AND other.decision IN ('rejected','changes_requested'))
        AND EXISTS(SELECT 1 FROM operators o WHERE o.id=? AND o.workspace_id=r.workspace_id)
        AND EXISTS(SELECT 1 FROM operators o WHERE o.id=? AND o.workspace_id=r.workspace_id)`)
      .bind(auditId, scope.operatorId, now, stepId, responseId, scope.workspaceId, scope.flowId, operatorId, scope.operatorId),
    db.prepare('UPDATE submission_approval_steps SET reviewer_operator_id=? WHERE id=? AND EXISTS(SELECT 1 FROM audit_entries WHERE id=?)')
      .bind(operatorId, stepId, auditId),
  ])
  if (!updated.meta.changes) throw new ConflictError('This approval cannot be reassigned to that operator.')
  return readSubmissionApprovals(db, scope, responseId)
}

export async function recordApprovalDecision(db: D1Database, responseId: string, stepId: string, input: ApprovalDecisionInput,
  reviewer: { scope: ApprovalScope } | { nonce: string }) {
  const now = new Date().toISOString()
  const actor = 'scope' in reviewer ? {
    sql: `r.workspace_id=? AND r.flow_id=? AND s.reviewer_operator_id=? AND s.external_name IS NULL
      AND EXISTS(SELECT 1 FROM operators o WHERE o.id=s.reviewer_operator_id AND o.workspace_id=r.workspace_id)`,
    params: [reviewer.scope.workspaceId, reviewer.scope.flowId, reviewer.scope.operatorId],
  } : {
    sql: `EXISTS(SELECT 1 FROM submission_approval_links l WHERE l.step_id=s.id AND ${validApprovalGrant})`,
    params: [reviewer.nonce, now],
  }
  const row = await db.prepare(`UPDATE submission_approval_steps AS s SET decision=?,comment=?,decided_at=?
    WHERE s.id=? AND s.response_id=? AND EXISTS(SELECT 1 FROM responses r WHERE ${readyApproval} AND ${actor.sql})
    RETURNING decision`).bind(input.decision, input.comment, now, stepId, responseId, ...actor.params).first()
  if (!row) {
    if ('nonce' in reviewer) throw new NotFoundError('This approval link is unavailable.')
    throw new ConflictError('This approval is no longer ready or assigned to you.')
  }
  return { decision: input.decision }
}
