import { NotFoundError } from '../../shared/errors'
import { choiceIdsSql } from '../../shared/otherChoices'
import { displayAnswer } from '../reporting'

const fromPartial = `FROM partial_responses p JOIN flow_revisions r ON r.id=p.revision_id
  JOIN flows f ON f.id=r.flow_id LEFT JOIN form_retention policy ON policy.flow_id=f.id
  JOIN flow_steps q ON q.revision_id=r.id AND q.stable_id=p.last_step_id`
const scope = `f.workspace_id=? AND f.id=? AND (p.expires_at>? OR policy.flow_id IS NOT NULL)`
const projection = `p.session_id AS id,p.revision_id AS revisionId,r.number AS revisionNumber,
  p.last_step_id AS lastStepId,q.prompt AS lastStep,p.updated_at AS updatedAt`
const pageSize = 20

type PartialSummary = {
  id: string; revisionId: string; revisionNumber: number; lastStepId: string; lastStep: string; updatedAt: string
}

export async function listPartialResponses(db: D1Database, workspaceId: string, flowId: string, revisionId?: string, before?: string) {
  if (!await db.prepare('SELECT 1 FROM flows WHERE workspace_id=? AND id=?').bind(workspaceId, flowId).first()) {
    throw new NotFoundError('This form does not exist.')
  }
  const rows = (await db.prepare(`SELECT ${projection} ${fromPartial} WHERE ${scope}
    AND (? IS NULL OR r.id=?) AND (? IS NULL OR p.session_id<?)
    ORDER BY p.session_id DESC LIMIT ?`)
    .bind(workspaceId, flowId, new Date().toISOString(), revisionId ?? null, revisionId ?? null, before ?? null, before ?? null, pageSize + 1)
    .all<PartialSummary>()).results
  const items = rows.slice(0, pageSize)
  return { items, next: rows.length > pageSize ? items.at(-1)!.id : null }
}

export async function readPartialResponse(db: D1Database, workspaceId: string, flowId: string, partialId: string) {
  const args = [workspaceId, flowId, new Date().toISOString(), partialId]
  const where = `${scope} AND p.session_id=?`
  const [metadata, answers, choices] = await db.batch([
    db.prepare(`SELECT ${projection} ${fromPartial} WHERE ${where}`).bind(...args),
    db.prepare(`SELECT a.step_id AS stepId,s.prompt,s.question_type AS type,s.question_settings_json AS settings,a.value_json AS value
      ${fromPartial} JOIN partial_response_answers a ON a.session_id=p.session_id
      JOIN flow_steps s ON s.revision_id=r.id AND s.stable_id=a.step_id
      WHERE ${where} ORDER BY s.position`).bind(...args),
    db.prepare(`SELECT a.step_id AS stepId,c.stable_id AS id,c.label
      ${fromPartial} JOIN partial_response_answers a ON a.session_id=p.session_id
      JOIN flow_steps s ON s.revision_id=r.id AND s.stable_id=a.step_id
      JOIN choice_options c ON c.step_id=s.id
      WHERE ${where} AND (s.question_type='matrix' OR c.stable_id IN (SELECT value FROM json_each(${choiceIdsSql('a.value_json')})))`).bind(...args),
  ])
  const row = metadata.results[0] as PartialSummary | undefined
  if (!row) throw new NotFoundError('This partial response is unavailable.')
  const labels = new Map((choices.results as Array<{stepId:string;id:string;label:string}>).map(choice => [`${choice.stepId}\0${choice.id}`, choice.label]))
  const items = answers.results as Array<{stepId:string;prompt:string;type:string;settings:string|null;value:string}>
  return { ...row, state: 'partial' as const, answers: items.map(item => {
    const value = JSON.parse(item.value) as unknown
    return { stepId: item.stepId, prompt: item.prompt, value, displayValue: displayAnswer(value, item.type, JSON.parse(item.settings ?? '{}'), id => {
      const label = labels.get(`${item.stepId}\0${id}`)
      if (label === undefined) throw new Error('A retained answer is missing its published choice label')
      return label
    }) }
  }) }
}

export async function erasePartialResponse(db: D1Database, workspaceId: string, operatorId: string, flowId: string, partialId: string) {
  const owned = `SELECT p.session_id FROM partial_responses p JOIN flow_revisions r ON r.id=p.revision_id
    JOIN flows f ON f.id=r.flow_id WHERE f.workspace_id=? AND f.id=? AND p.session_id=?`
  const args = [workspaceId, flowId, partialId]
  const [, , erased] = await db.batch([
    db.prepare(`INSERT INTO audit_entries(id,workspace_id,kind,actor_operator_id,subject_type,subject_id,details_json,created_at)
      SELECT ?,?, 'partial.erased', ?, 'flow', ?, '{}', ? WHERE EXISTS (${owned})`)
      .bind(crypto.randomUUID(), workspaceId, operatorId, flowId, new Date().toISOString(), ...args),
    db.prepare(`UPDATE respondent_sessions SET partial_capture_ended=1 WHERE id IN (${owned})`).bind(...args),
    db.prepare(`DELETE FROM partial_responses WHERE session_id IN (${owned}) RETURNING session_id`).bind(...args),
    db.prepare(`INSERT INTO restore_erasure_checkpoint(singleton,epoch)
      SELECT 1,1 WHERE changes()>0 ON CONFLICT(singleton) DO UPDATE SET epoch=epoch+1`),
  ])
  if (!erased.results.length) throw new NotFoundError('This partial response is unavailable.')
}
