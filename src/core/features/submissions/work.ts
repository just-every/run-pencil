import { ConflictError, ForbiddenError, NotFoundError } from '../../shared/errors'
import { releasedSubmission } from './read'
import type { FinishWork, ScheduleWork, SubmissionWork, WorkMail } from './work-model'
import { activeWorkOperator, workCanFinish } from './work-policy'
import { submissionBatch } from './write'

export type WorkScope = { workspaceId: string; flowId: string; responseId: string; operatorId: string }
const responseScope = `r.id=? AND r.flow_id=? AND r.workspace_id=? AND ${releasedSubmission}`
const operatorEligible = `EXISTS(SELECT 1 FROM operators o WHERE o.id=? AND o.workspace_id=r.workspace_id AND ${activeWorkOperator})`
const finishable = workCanFinish('?', '?')

export async function readSubmissionWork(db: D1Database, scope: WorkScope): Promise<{ work: SubmissionWork | null }> {
  const { workspaceId, flowId, responseId, operatorId } = scope
  type WorkRow = Pick<SubmissionWork, 'id' | 'kind' | 'state' | 'deadlineAt'> & {
    assigneeId: string | null; assigneeName: string; escalationId: string | null; escalationName: string; armed: number; canFinish: number | null
  }
  const [selection, deliveries] = await db.batch([
    db.prepare(`SELECT work.id,work.kind,work.state,work.deadline_at AS deadlineAt,work.armed,
        a.id AS assigneeId,a.display_name AS assigneeName,e.id AS escalationId,e.display_name AS escalationName,
        (work.state='pending' AND ${finishable}) AS canFinish
      FROM responses r LEFT JOIN submission_work_items work ON work.id=(
        SELECT id FROM submission_work_items WHERE response_id=r.id ORDER BY sequence DESC LIMIT 1
      ) LEFT JOIN operators a ON a.id=work.assignee_id AND a.workspace_id=r.workspace_id
      LEFT JOIN operators e ON e.id=work.escalation_id AND e.workspace_id=r.workspace_id
      WHERE ${responseScope}`).bind(operatorId, operatorId, new Date().toISOString(), responseId, flowId, workspaceId),
    db.prepare(`SELECT d.id,d.kind,d.due_at AS dueAt,d.status,d.attempts,d.reason
      FROM responses r JOIN submission_work_items work ON work.id=(
        SELECT id FROM submission_work_items WHERE response_id=r.id ORDER BY sequence DESC LIMIT 1
      ) JOIN submission_work_mail d ON d.work_id=work.id WHERE ${responseScope} ORDER BY d.due_at`).bind(responseId, flowId, workspaceId),
  ])
  const row = selection.results[0] as WorkRow | undefined
  if (!row) throw new NotFoundError('This released submission is not in your form.')
  if (!row.id) return { work: null }
  const { assigneeId, assigneeName, escalationId, escalationName, armed, canFinish, ...work } = row
  return { work: { ...work, paused: armed === 0, canFinish: Boolean(canFinish),
    assignee: assigneeId ? { id: assigneeId, displayName: assigneeName } : null,
    escalation: escalationId ? { id: escalationId, displayName: escalationName } : null, deliveries: deliveries.results as WorkMail[] } }
}

export async function scheduleSubmissionWork(db: D1Database, scope: WorkScope, input: ScheduleWork) {
  const { workspaceId, flowId, responseId, operatorId } = scope
  const id = crypto.randomUUID(), started = new Date(), now = started.toISOString()
  const at = (minutes: number) => new Date(started.getTime() + minutes * 60_000).toISOString()
  const deadline = at(input.deadlineMinutes)
  const pending = "EXISTS(SELECT 1 FROM submission_work_items work WHERE work.response_id=r.id AND work.state='pending')"
  const mail = [...input.reminderMinutes.map(minutes => ({ kind: 'reminder', due: at(minutes) })), { kind: 'escalation', due: deadline }]
  await submissionBatch(db, [
    db.prepare(`INSERT INTO submission_write_assertions(ok) SELECT CASE WHEN EXISTS(
      SELECT 1 FROM responses r WHERE ${responseScope} AND ${operatorEligible}
      AND ${operatorEligible} AND ${operatorEligible} AND NOT ${pending}) THEN 1 ELSE 0 END`)
      .bind(responseId, flowId, workspaceId, operatorId, input.assigneeId, input.escalationId),
    // The inbox version also protects the scheduled work from native import undo.
    db.prepare(`INSERT INTO submission_workflows(response_id,version,updated_at) VALUES(?,1,?)
      ON CONFLICT(response_id) DO UPDATE SET version=version+1,updated_at=excluded.updated_at`).bind(responseId, now),
    db.prepare(`INSERT INTO submission_work_items(id,response_id,sequence,kind,assignee_id,escalation_id,deadline_at,created_at,updated_at)
      SELECT ?,response_id,version,?,?,?,?,?,? FROM submission_workflows WHERE response_id=?`)
      .bind(id, input.kind, input.assigneeId, input.escalationId, deadline, now, now, responseId),
    ...mail.map(({ kind, due }) => db.prepare('INSERT INTO submission_work_mail(id,work_id,kind,due_at,available_at) VALUES(?,?,?,?,?)')
      .bind(crypto.randomUUID(), id, kind, due, due)),
    db.prepare(`INSERT INTO audit_entries(id,workspace_id,kind,actor_operator_id,subject_type,subject_id,details_json,created_at)
      VALUES(?,?,'submission.work_scheduled',?,'response',?,?,?)`).bind(crypto.randomUUID(), workspaceId, operatorId, responseId, JSON.stringify({ kind: input.kind }), now),
    db.prepare('DELETE FROM submission_write_assertions'),
  ])
  return readSubmissionWork(db, scope)
}

export async function finishSubmissionWork(db: D1Database, scope: WorkScope, workId: string, { action }: FinishWork) {
  const { work } = await readSubmissionWork(db, scope)
  if (!work || work.id !== workId || work.state !== 'pending') throw new ConflictError('This work is no longer pending. Reload the submission.')
  if (action === 'finish' && !work.canFinish) throw new ForbiddenError('The assigned operator or the escalation operator after the deadline can finish this work.')
  const { workspaceId, flowId, responseId, operatorId } = scope
  const now = new Date().toISOString()
  const state = action === 'cancel' ? 'cancelled' : work.kind === 'approval' ? 'approved' : 'completed'
  const status = state === 'approved' ? 'approved' : state === 'completed' ? 'done' : null
  await submissionBatch(db, [
    db.prepare(`INSERT INTO submission_write_assertions(ok) SELECT CASE WHEN EXISTS(
      SELECT 1 FROM responses r JOIN submission_work_items work ON work.response_id=r.id
      WHERE ${responseScope} AND ${operatorEligible} AND work.id=? AND work.state='pending' AND (?='cancel' OR ${finishable})
    ) THEN 1 ELSE 0 END`).bind(responseId, flowId, workspaceId, operatorId, workId, action, operatorId, operatorId, now),
    db.prepare('UPDATE submission_work_items SET state=?,updated_at=? WHERE id=?').bind(state, now, workId),
    db.prepare(`INSERT INTO audit_entries(id,workspace_id,kind,actor_operator_id,subject_type,subject_id,details_json,created_at)
      SELECT ?,?,'submission.status_changed',?,'response',response_id,'{"fields":1}',?
      FROM submission_workflows WHERE response_id=? AND status_id<>?`)
      .bind(crypto.randomUUID(), workspaceId, operatorId, now, responseId, status),
    db.prepare(`UPDATE submission_workflows SET status_id=COALESCE(?,status_id),version=version+1,updated_at=? WHERE response_id=?`)
      .bind(status, now, responseId),
    db.prepare(`INSERT INTO audit_entries(id,workspace_id,kind,actor_operator_id,subject_type,subject_id,details_json,created_at)
      VALUES(?,?,'submission.work_closed',?,'response',?,?,?)`).bind(crypto.randomUUID(), workspaceId, operatorId, responseId, JSON.stringify({ state }), now),
    db.prepare('DELETE FROM submission_write_assertions'),
  ])
  return readSubmissionWork(db, scope)
}
