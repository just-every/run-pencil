import { ValidationError } from '../../shared/errors'
import { dollarCents } from '../../shared/contactCurrency'
import { requireSubmissionFlow } from './read'
import { approvalConditionType, type ApprovalField, type ApprovalPlan, type ApprovalPlanInput } from './approvalModel'
import { submissionBatch } from './write'

export type ApprovalScope = { workspaceId: string; flowId: string; operatorId: string }

async function approvalPlanContext(db: D1Database, { workspaceId, flowId }: ApprovalScope) {
  await requireSubmissionFlow(db, workspaceId, flowId)
  const [plans, revisions, questions] = await db.batch([
    db.prepare('SELECT version,steps_json AS stepsJson,notify_respondent AS notifyRespondent FROM submission_approval_plans WHERE flow_id=?').bind(flowId),
    db.prepare("SELECT id FROM flow_revisions WHERE flow_id=? AND state='published' AND is_current=1").bind(flowId),
    db.prepare(`SELECT s.stable_id AS id,s.prompt,s.question_type AS questionType FROM flow_steps s
      JOIN flow_revisions v ON v.id=s.revision_id WHERE v.flow_id=? AND v.state='published' AND v.is_current=1
      AND s.kind='question' ORDER BY s.position,s.id`).bind(flowId),
  ])
  const plan = plans.results[0] as { version: number; stepsJson: string; notifyRespondent: number } | undefined
  return {
    revisionId: (revisions.results[0] as { id: string } | undefined)?.id,
    plan: { version: plan?.version ?? 0, notifyRespondent: Boolean(plan?.notifyRespondent), steps: plan ? JSON.parse(plan.stepsJson) as ApprovalPlan['steps'] : [], fields: questions.results as ApprovalField[] },
  }
}

export async function readApprovalPlan(db: D1Database, scope: ApprovalScope): Promise<ApprovalPlan> {
  return (await approvalPlanContext(db, scope)).plan
}

export async function saveApprovalPlan(db: D1Database, scope: ApprovalScope, input: ApprovalPlanInput): Promise<ApprovalPlan> {
  const { flowId, workspaceId, operatorId } = scope
  const { revisionId, plan: { fields } } = await approvalPlanContext(db, scope)
  if (!revisionId && input.steps.length) throw new ValidationError('Publish the form before setting up approvals.')
  const questions = new Map(fields.map(field => [field.id, field.questionType]))
  const operators = new Set<string>()
  for (const { reviewer, condition } of input.steps) {
    if (reviewer.kind === 'operator') operators.add(reviewer.operatorId)
    else if (!reviewer.allowedFields.every(fieldId => questions.has(fieldId))) throw new ValidationError('Select fields from the published form.')
    if (!condition) continue
    const question = questions.get(condition.fieldId)
    const valueType = question && approvalConditionType(question)
    if (!valueType || typeof condition.value !== valueType || (valueType !== 'number' && condition.comparison !== 'equals')
      || (question === 'currency' && dollarCents(String(condition.value)) === undefined)) {
      throw new ValidationError('Choose a supported question and enter a matching answer condition.')
    }
  }
  const now = new Date().toISOString()
  const notifyRespondent = input.notifyRespondent ?? false
  await submissionBatch(db, [
    db.prepare(`INSERT INTO submission_write_assertions(ok) SELECT CASE WHEN
      EXISTS(SELECT 1 FROM flows WHERE id=? AND workspace_id=?)
      AND (SELECT id FROM flow_revisions WHERE flow_id=? AND state='published' AND is_current=1) IS ?
      AND COALESCE((SELECT version FROM submission_approval_plans WHERE flow_id=?),0)=?
      AND NOT EXISTS(SELECT 1 FROM form_import_native_publication_fences WHERE target_id=?)
      AND NOT EXISTS(SELECT 1 FROM json_each(?) j WHERE NOT EXISTS(
        SELECT 1 FROM operators o WHERE o.id=j.value AND o.workspace_id=?))
      THEN 1 ELSE 0 END`).bind(flowId, workspaceId, flowId, revisionId ?? null, flowId, input.version, flowId, JSON.stringify([...operators, operatorId]), workspaceId),
    db.prepare(`INSERT INTO submission_approval_plans(flow_id,version,steps_json,updated_at,notify_respondent) VALUES(?,?,?,?,?)
      ON CONFLICT(flow_id) DO UPDATE SET version=excluded.version,steps_json=excluded.steps_json,updated_at=excluded.updated_at,notify_respondent=excluded.notify_respondent`)
      .bind(flowId, input.version + 1, JSON.stringify(input.steps), now, Number(notifyRespondent)),
    db.prepare(`INSERT INTO audit_entries(id,workspace_id,kind,actor_operator_id,subject_type,subject_id,details_json,created_at)
      VALUES(?,?,'submission.approval_plan_saved',?,'flow',?,json_object('steps',?),?)`)
      .bind(crypto.randomUUID(), workspaceId, operatorId, flowId, input.steps.length, now),
    db.prepare(`UPDATE form_import_native_clock SET revision=revision+1 WHERE id=1
      AND EXISTS(SELECT 1 FROM form_import_targets WHERE target_id=? AND kind='form')`).bind(flowId),
    db.prepare(`INSERT INTO form_import_native_epochs(target_id,revision)
      SELECT target_id,(SELECT revision FROM form_import_native_clock WHERE id=1) FROM form_import_targets
      WHERE target_id=? AND kind='form' ON CONFLICT(target_id) DO UPDATE SET revision=excluded.revision`).bind(flowId),
    db.prepare('DELETE FROM submission_write_assertions'),
  ])
  return { version: input.version + 1, steps: input.steps, fields, notifyRespondent }
}
