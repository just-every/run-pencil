import { ConflictError, NotFoundError, ValidationError } from '../../shared/errors'
import type { DraftMentions } from '../notifications'

export type DraftComment = {
  id: string
  author: string | null
  body: string
  mentionedOperator: string | null
  createdAt: string
}

export type DraftDiscussionView = {
  thread: { resolvedAt: string | null; resolvedBy: string | null } | null
  comments: DraftComment[]
  operators: Array<{ id: string; name: string; email: string }>
  editable: boolean
}

type StepScope = { workspaceId: string; operatorId: string; flowId: string; stepId: string }

const draftStep = `
  FROM flow_steps s
  JOIN flow_revisions r ON r.id = s.revision_id AND r.state = 'draft'
  JOIN flows f ON f.id = r.flow_id
  WHERE f.workspace_id = ? AND f.id = ? AND s.stable_id = ?
`
const activeTeammates = `
  FROM operators o WHERE o.workspace_id = ? AND o.id <> ?
    AND NOT EXISTS (
      SELECT 1 FROM operator_auth_links l JOIN oa_operators a ON a.id = l.auth_id
      WHERE l.operator_id = o.id AND a.status = 'inactive'
    )
`

export class DraftDiscussion {
  constructor(private db: D1Database, private mentions: DraftMentions) {}

  private async step(scope: StepScope) {
    const row = await this.db.prepare(`
      SELECT s.id, f.status,
        (SELECT resolved_at FROM draft_step_threads WHERE step_id = s.id) AS resolvedAt
      ${draftStep}
    `).bind(scope.workspaceId, scope.flowId, scope.stepId)
      .first<{ id: string; status: string; resolvedAt: string | null }>()
    if (!row) throw new NotFoundError('This draft step does not exist.')
    return row
  }

  async read(scope: StepScope): Promise<DraftDiscussionView> {
    const { workspaceId, operatorId, flowId, stepId } = scope
    const [stepResult, comments, teammates] = await this.db.batch([
      this.db.prepare(`
        SELECT f.status, t.id AS threadId, t.resolved_at AS resolvedAt,
          (SELECT display_name FROM operators WHERE id = t.resolved_by_operator_id AND workspace_id = f.workspace_id) AS resolvedBy
        FROM (SELECT s.id AS step_id, f.workspace_id, f.status ${draftStep}) f
        LEFT JOIN draft_step_threads t ON t.step_id = f.step_id
      `).bind(workspaceId, flowId, stepId),
      this.db.prepare(`
        SELECT c.id, c.body, c.created_at AS createdAt, author.display_name AS author, recipient.display_name AS mentionedOperator
        FROM (SELECT s.id AS step_id, f.workspace_id ${draftStep}) step
        JOIN draft_step_threads t ON t.step_id = step.step_id
        JOIN draft_step_comments c ON c.thread_id = t.id
        LEFT JOIN operators author ON author.id = c.author_id AND author.workspace_id = step.workspace_id
        LEFT JOIN draft_mention_notifications n ON n.comment_id = c.id
        LEFT JOIN operators recipient ON recipient.id = n.operator_id AND recipient.workspace_id = step.workspace_id
        ORDER BY c.created_at, c.id
      `).bind(workspaceId, flowId, stepId),
      this.db.prepare(`SELECT o.id, o.display_name AS name, o.email ${activeTeammates} ORDER BY o.display_name, o.id`).bind(workspaceId, operatorId),
    ])
    const row = stepResult.results[0] as { status: string; threadId: string | null; resolvedAt: string | null; resolvedBy: string | null } | undefined
    if (!row) throw new NotFoundError('This draft step does not exist.')
    return {
      thread: row.threadId ? { resolvedAt: row.resolvedAt, resolvedBy: row.resolvedBy } : null,
      comments: comments.results as DraftComment[],
      operators: teammates.results as DraftDiscussionView['operators'],
      editable: row.status !== 'archived' && !row.resolvedAt,
    }
  }

  async post(scope: StepScope, body: string, mentionedOperatorId: string | null) {
    const { workspaceId, operatorId, flowId, stepId } = scope
    const step = await this.step(scope)
    if (step.status === 'archived') throw new ValidationError('Duplicate an archived flow before editing.')
    if (step.resolvedAt) throw new ConflictError('This discussion is resolved.')
    const id = crypto.randomUUID()
    const now = new Date().toISOString()
    // Both writes use the live draft and active operator roster. A publish, deletion
    // or access removal between requests cannot create an orphaned notification.
    const writableStep = `
      ${draftStep} AND s.id = ? AND f.status <> 'archived'
      AND EXISTS (SELECT 1 FROM operators WHERE id = ? AND workspace_id = f.workspace_id)
      AND (? IS NULL OR EXISTS (SELECT 1 ${activeTeammates} AND o.id = ?))
    `
    const bindings = [workspaceId, flowId, stepId, step.id, operatorId, mentionedOperatorId, workspaceId, operatorId, mentionedOperatorId]
    const [, comment] = await this.db.batch([
      this.db.prepare(`
        INSERT INTO draft_step_threads (id, step_id)
        SELECT ?, s.id ${writableStep} ON CONFLICT(step_id) DO NOTHING
      `).bind(crypto.randomUUID(), ...bindings),
      this.db.prepare(`
        INSERT INTO draft_step_comments (id, thread_id, author_id, body, created_at)
        SELECT ?, t.id, ?, ?, ? FROM draft_step_threads t
        WHERE t.step_id IN (SELECT s.id ${writableStep}) AND t.resolved_at IS NULL
        RETURNING id
      `).bind(id, operatorId, body, now, ...bindings),
      ...(mentionedOperatorId ? [this.mentions.prepareDelivery(id, mentionedOperatorId)] : []),
    ])
    if (!comment.results.length) {
      if (mentionedOperatorId && !await this.db.prepare(`SELECT o.id ${activeTeammates} AND o.id = ?`).bind(workspaceId, operatorId, mentionedOperatorId).first()) {
        throw new ValidationError('Choose another active operator in this workspace.')
      }
      throw new ConflictError('This draft discussion changed. Refresh and try again.')
    }
    return { id }
  }

  async resolve(scope: StepScope) {
    const { workspaceId, operatorId, flowId, stepId } = scope
    const row = await this.db.prepare(`
      UPDATE draft_step_threads SET resolved_at = COALESCE(resolved_at, ?),
        resolved_by_operator_id = CASE WHEN resolved_at IS NULL THEN ? ELSE resolved_by_operator_id END
      WHERE step_id IN (SELECT s.id ${draftStep} AND f.status <> 'archived'
        AND EXISTS (SELECT 1 FROM operators WHERE id = ? AND workspace_id = f.workspace_id))
      RETURNING id
    `).bind(new Date().toISOString(), operatorId, workspaceId, flowId, stepId, operatorId).first()
    if (!row) throw new NotFoundError('This editable draft discussion does not exist.')
  }
}
