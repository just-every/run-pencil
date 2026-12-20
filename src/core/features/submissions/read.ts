import { admittedResponseSql } from '../payments/admission'
import { workflowScope } from './filter'
import type { FollowUpRule } from './follow-up-model'
import { readFollowUp } from './follow-ups'
import { NotFoundError } from '../../shared/errors'
import { builtinStatuses, submissionLimits, type SubmissionDetail, type SubmissionMetadata, type SubmissionNote, type SubmissionOptions, type SubmissionOperator, type SubmissionStatus } from './model'
export const releasedSubmission = "r.state='released' AND (r.source!='imported' OR EXISTS(SELECT 1 FROM form_import_targets it WHERE it.target_id=r.id AND it.kind='response' AND it.workspace_id=r.workspace_id))"
export async function requireSubmissionFlow(db: D1Database, workspaceId: string, flowId: string) {
  if (!await db.prepare('SELECT id FROM flows WHERE id=? AND workspace_id=?').bind(flowId, workspaceId).first()) throw new NotFoundError('This form is not in your workspace.')
}
export async function submissionOptions(db: D1Database, workspaceId: string, flowId: string): Promise<SubmissionOptions> {
  await requireSubmissionFlow(db, workspaceId, flowId)
  const [statuses, operators, rule] = await db.batch([
    db.prepare('SELECT id,name,1 AS custom FROM submission_statuses WHERE flow_id=? ORDER BY created_at,id').bind(flowId),
    db.prepare('SELECT id,display_name AS displayName FROM operators WHERE workspace_id=? ORDER BY display_name,id').bind(workspaceId),
    db.prepare('SELECT follow_up_metric AS metric,follow_up_threshold AS threshold,follow_up_hours AS deadlineHours,follow_up_assignee AS assigneeId FROM flows WHERE id=? AND workspace_id=? AND follow_up_assignee IS NOT NULL').bind(flowId, workspaceId),
  ])
  return { followUpRule: (rule.results[0] as FollowUpRule | undefined) ?? null, statuses: [...builtinStatuses, ...(statuses.results as SubmissionStatus[]).map(status => ({ ...status, custom: true }))], operators: operators.results as SubmissionOperator[], limits: submissionLimits }
}
export async function readSubmissions(db: D1Database, workspaceId: string, flowId: string, responseIds: string[]): Promise<{ submissions: SubmissionMetadata[] }> {
  await requireSubmissionFlow(db, workspaceId, flowId)
  const ids = JSON.stringify(responseIds)
  // All reads have the same bounded response cohort; no answer or note body is loaded for a page.
  const [rows, tags] = await db.batch([
    db.prepare(`SELECT r.id AS responseId,COALESCE(w.version,0) AS version,COALESCE(w.status_id,'new') AS statusId,w.updated_at AS updatedAt, w.due_at AS followUpDueAt,w.closed_at AS followUpClosedAt,w.reply_state AS followUpDelivery,
      o.id AS assigneeId,o.display_name AS assigneeName,(SELECT count(*) FROM submission_notes n WHERE n.response_id=r.id) AS noteCount
      FROM responses r LEFT JOIN submission_workflows w ON w.response_id=r.id LEFT JOIN operators o ON o.id=w.assignee_id AND o.workspace_id=r.workspace_id
      WHERE r.workspace_id=? AND r.flow_id=? AND ${releasedSubmission} AND r.id IN (SELECT value FROM json_each(?))`).bind(workspaceId, flowId, ids),
    db.prepare(`SELECT t.response_id AS responseId,t.tag FROM submission_tags t JOIN responses r ON r.id=t.response_id WHERE r.workspace_id=? AND r.flow_id=? AND ${releasedSubmission} AND r.id IN (SELECT value FROM json_each(?)) ORDER BY t.tag`).bind(workspaceId, flowId, ids),
  ])
  type Row = Omit<SubmissionMetadata, 'assignee' | 'tags'> & { assigneeId: string | null; assigneeName: string | null }
  if (rows.results.length !== responseIds.length) throw new NotFoundError('One or more released submissions are not in this form.')
  const items = rows.results as Row[], tagRows = tags.results as Array<{ responseId: string; tag: string }>
  return { submissions: responseIds.map(id => { const { assigneeId, assigneeName, ...row } = items.find(item => item.responseId === id)!; return { ...row, assignee: assigneeId ? { id: assigneeId, displayName: assigneeName! } : null, tags: tagRows.filter(tag => tag.responseId === id).map(tag => tag.tag) } }) }
}
export async function submissionDetail(db: D1Database, workspaceId: string, flowId: string, responseId: string, notesOffset: number, operatorId: string): Promise<SubmissionDetail> {
  const { submissions: [submission] } = await readSubmissions(db, workspaceId, flowId, [responseId])
  const rows = (await db.prepare(`SELECT n.id,n.text,n.created_at AS createdAt,o.id AS authorId,o.display_name AS authorName FROM submission_notes n
    JOIN responses r ON r.id=n.response_id LEFT JOIN operators o ON o.id=n.author_id AND o.workspace_id=r.workspace_id
    WHERE n.response_id=? AND r.workspace_id=? AND r.flow_id=? AND ${releasedSubmission} ORDER BY n.created_at,n.id LIMIT 50 OFFSET ?`).bind(responseId, workspaceId, flowId, notesOffset).all<{ id: string; text: string; createdAt: string; authorId: string | null; authorName: string | null }>()).results
  const notes: SubmissionNote[] = rows.map(({ authorId, authorName, ...note }) => ({ ...note, author: authorId ? { id: authorId, displayName: authorName! } : null }))
  return { followUp: await readFollowUp(db, workspaceId, flowId, responseId, operatorId), submission, notes, notesOffset, ...(notesOffset + notes.length < submission.noteCount ? { nextNotesOffset: notesOffset + notes.length } : {}) }
}

export type QueuePosition = { dueAt: string; responseId: string }
export type QueueQuery = {
  assignment?: 'mine' | 'unassigned' | 'all'
  state?: 'open' | 'closed'
  after?: QueuePosition
  limit?: number
}

// Page by immutable deadline and ID. Removing an item from the selection by
// assigning or closing it must not shift the next page. Never load answers.
export async function followUpQueue(db: D1Database, workspaceId: string, flowId: string, sponsorId: string, query: QueueQuery) {
  const { followUpRule, operators } = await submissionOptions(db, workspaceId, flowId)
  const filter = workflowScope({ followUp: query.state ?? 'open',
    workflowAssignee: query.assignment === 'mine' ? sponsorId : query.assignment === 'unassigned' ? 'unassigned' : undefined })
  const limit = query.limit ?? submissionLimits.pageSize
  const rows = await db.prepare(`SELECT r.id AS responseId,r.revision_id AS revisionId,w.version,w.due_at AS dueAt,
      w.assignee_id AS assigneeId,w.closed_at AS closedAt,w.reply_state AS delivery,
      CASE WHEN r.source='invitation' AND l.id IS NOT NULL AND coalesce(json_extract(l.policy_json,'$.channel'),'email')='email'
        THEN 1 ELSE 0 END AS emailInvitation
    FROM responses r JOIN submission_workflows w ON w.response_id=r.id
    LEFT JOIN invitation_participants p ON p.id=r.participant_id AND p.workspace_id=r.workspace_id AND p.revision_id=r.revision_id
    LEFT JOIN invitation_launches l ON l.id=p.launch_id
    WHERE r.workspace_id=? AND r.flow_id=? AND ${admittedResponseSql('r')} AND ${filter.parts.join(' AND ')}
      AND (w.due_at,r.id)>(?,?) ORDER BY w.due_at,r.id LIMIT ?`)
    .bind(workspaceId, flowId, ...filter.bindings, query.after?.dueAt ?? '', query.after?.responseId ?? '', limit + 1)
    .all<QueuePosition & { revisionId: string; version: number; assigneeId: string | null; closedAt: string | null; delivery: string | null; emailInvitation: number }>()
  const items = rows.results.slice(0, limit).map(row => ({ ...row, emailInvitation: Boolean(row.emailInvitation) }))
  const last = items.at(-1)
  return { sponsorId, operatorIds: operators.map(o => o.id), followUpRule, items,
    next: last && rows.results.length > limit ? { dueAt: last.dueAt, responseId: last.responseId } : null }
}

export async function followUpAssignment(db: D1Database, workspaceId: string, flowId: string, revisionId: string, responseId: string) {
  const item = await db.prepare(`SELECT w.version, w.assignee_id AS assigneeId, w.closed_at AS closedAt
    FROM responses r JOIN submission_workflows w ON w.response_id=r.id
    WHERE r.workspace_id=? AND r.flow_id=? AND r.revision_id=? AND r.id=?
      AND ${admittedResponseSql('r')} AND w.due_at IS NOT NULL`)
    .bind(workspaceId, flowId, revisionId, responseId).first<{ version: number; assigneeId: string | null; closedAt: string | null }>()
  if (!item) throw new NotFoundError('No follow-up for this response.')
  return item
}
