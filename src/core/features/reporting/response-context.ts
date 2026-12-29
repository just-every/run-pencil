import { NotFoundError, ValidationError } from '../../shared/errors'
import { isOtherAnswer, selectedChoiceIds } from '../../shared/otherChoices'
import { contactScope, followUpSource, followUpPermission } from '../submissions'
import { generation, openCursor, sealCursor, type EvidenceScope } from './cursor'
import { retainedAnswer } from './retainedAnswer'

export const contextRestart = 'Discard earlier pages and restart this selection without the “after” argument.'

export type ContextQuery = {
  flowId: string; revisionId: string; questionIds: string[]
  responseId?: string; after?: string; limit?: number
  /** Answers from an earlier product, found by words in a text answer or by one exact email address. */
  imported?: true; search?: string
}
type Access = { workspaceId: string; sessionId: string; workflow: boolean; audience: boolean }
// Pre-migration cursors cannot account for earlier payment transitions.
// A distinct kind also prevents old Workers accepting these positions on undo.
type Cursor = EvidenceScope & { kind: 'response-context-v2'; selection: string; last: string }
type Question = { id: string; prompt: string; helperText: string | null; type: string; settings: string | null; required: number }
type Choice = { questionId: string; id: string; label: string }
type Row = {
  responseId: string; responseVersion: string; submittedAt: string; permission: string | null
  version: number; dueAt: string | null; closedAt: string | null; assigneeId: string | null
}
type Answer = { responseId: string; questionId: string; valueJson: string }

// A positive list keeps identity, files, payments and other consent purposes
// outside the projection even when new field types are added to the ledger.
const questions = `FROM flow_steps s JOIN flow_revisions v ON v.id=s.revision_id
  JOIN flows f ON f.id=v.flow_id WHERE f.workspace_id=? AND f.id=? AND v.id=? AND v.state='published'
  AND s.kind='question' AND s.stable_id IN (SELECT value FROM json_each(?))
  AND NOT EXISTS (SELECT 1 FROM json_each(v.form_settings_json,'$.prefill') mapping
    WHERE json_extract(mapping.value,'$.stepId')=s.stable_id)
  AND (s.question_type IN ('single_choice','multiple_choice','dropdown','priority','yes_no',
    'short_text','long_text','nps','csat','ces','rating','thumbs_rating','emoji_rating')
    OR (s.question_type='consent' AND json_extract(s.question_settings_json,'$.purpose')='feedback_follow_up'))`

function answer(question: Question, choices: Choice[], stored?: Answer) {
  const { id: questionId, type, prompt } = question
  const settings = JSON.parse(question.settings ?? '{}')
  const field = { questionId, type, prompt, helperText: question.helperText, purpose: type === 'consent' ? 'feedback_follow_up' : null }
  if (!stored) return { ...field, value: null, labels: [] }
  const value = JSON.parse(stored.valueJson)
  const options = choices.filter(item => item.questionId === questionId)
  retainedAnswer(type, value, options.map(item => item.id), settings, Boolean(question.required))
  if (options.length) {
    const ids = selectedChoiceIds(value)
    return { ...field, value: isOtherAnswer(value) ? ids : value, labels: ids.map(id => options.find(c => c.id === id)!.label) }
  }
  return { ...field, value: type === 'consent' ? value.accepted : value, labels: [] }
}

/** A bounded native ledger projection. Never correlate per-question report positions.
 * Keep the page, current permissions and answers in one database snapshot. */
export async function responseContext(db: D1Database, secret: string, access: Access, query: ContextQuery) {
  const { workspaceId, sessionId } = access
  const { flowId, revisionId, questionIds, responseId, limit = 5, imported = false, search } = query
  const selection = JSON.stringify([revisionId, questionIds, responseId, ...(imported ? ['imported', search] : [])])
  const cursor: Cursor = query.after ? await openCursor(query.after, secret) : {
    kind: 'response-context-v2', workspaceId, sessionId, flowId, selection, last: '',
    cutoff: new Date().toISOString(), generation: await generation(db, workspaceId),
  }
  if (cursor.kind !== 'response-context-v2' || cursor.workspaceId !== workspaceId || cursor.sessionId !== sessionId ||
      cursor.flowId !== flowId || cursor.selection !== selection) throw new ValidationError(contextRestart)
  const ids = JSON.stringify(questionIds)
  const fields = [workspaceId, flowId, revisionId, ids]
  const page = `SELECT r.id FROM responses r
    WHERE r.workspace_id=? AND r.flow_id=? AND r.revision_id=? AND ${followUpSource('?', imported)}
      ${search ? `AND EXISTS(SELECT 1 FROM response_answers a JOIN flow_steps s ON s.revision_id=r.revision_id AND s.stable_id=a.step_id WHERE a.response_id=r.id
        AND (s.question_type IN ('short_text','long_text') AND instr(lower(json_extract(a.value_json,'$')),lower(?))>0 OR s.question_type='email' AND lower(json_extract(a.value_json,'$'))=lower(?)))` : ''}
      AND r.id>? AND (? IS NULL OR r.id=?) ORDER BY r.id LIMIT ?`
  const params = [workspaceId, flowId, revisionId, cursor.cutoff, cursor.cutoff, ...(search ? [search, search] : []), cursor.last, responseId ?? null, responseId ?? null]
  const [steps, options, rows, values] = await db.batch([
    db.prepare(`SELECT s.stable_id AS id,s.prompt,s.helper_text AS helperText,s.question_type AS type,s.question_settings_json AS settings,s.required
      ${questions} ORDER BY s.position`).bind(...fields),
    db.prepare(`SELECT s.stable_id AS questionId,c.stable_id AS id,c.label FROM choice_options c
      JOIN flow_steps s ON c.step_id=s.id WHERE s.id IN (SELECT s.id ${questions})`).bind(...fields),
    db.prepare(`SELECT r.id AS responseId,r.updated_at AS responseVersion,r.completed_at AS submittedAt,
      ${access.audience && !imported ? followUpPermission : 'NULL'} AS permission,
      COALESCE(w.version,0) AS version,w.due_at AS dueAt,w.closed_at AS closedAt,w.assignee_id AS assigneeId
      ${contactScope} LEFT JOIN submission_workflows w ON w.response_id=r.id
      WHERE r.id IN (${page}) ORDER BY r.id`).bind(...params, limit + 1),
    db.prepare(`SELECT a.response_id AS responseId,a.step_id AS questionId,a.value_json AS valueJson
      FROM response_answers a WHERE a.response_id IN (${page}) AND a.step_id IN (SELECT s.stable_id ${questions})`)
      .bind(...params, limit, ...fields),
  ])
  const unreadable = questionIds.filter(id => !(steps.results as Question[]).some(step => step.id === id))
  if (unreadable.length) throw new NotFoundError(`Leave out ${unreadable.join(', ')}. Only choice, yes/no, score and text questions without prefill, and feedback_follow_up consent, on this publication can be read together. Email and other contact questions stay out. To answer one open request assigned to your sponsor, use reply_address.`)
  if (responseId && !rows.results.length) {
    throw new NotFoundError('Choose a released response on this publication.')
  }
  // Check the whole selection after reading the page. A swap can preserve
  // the count, and the response that left may already have been returned.
  const changed = await db.prepare(`SELECT 1 FROM reporting_context_changes
    WHERE workspace_id=? AND revision_id=? AND generation>? AND eligible_at<=? LIMIT 1`)
    .bind(workspaceId, revisionId, cursor.generation, cursor.cutoff).first()
  if (changed) throw new ValidationError(contextRestart)
  const items = (rows.results as Row[]).slice(0, limit).map(({ responseId, responseVersion, submittedAt, permission, ...workflow }) => {
    const answers = (steps.results as Question[]).map(step => answer(step, options.results as Choice[],
      (values.results as Answer[]).find(a => a.responseId === responseId && a.questionId === step.id)))
    return { responseId, responseVersion, permission, workflow: access.workflow && !imported ? workflow : null, answers, ...(imported ? { imported, submittedAt } : {}) }
  })
  const next = rows.results.length > limit ? await sealCursor({ ...cursor, last: items.at(-1)!.responseId }, secret) : null
  return { flowId, revisionId, items, next }
}
