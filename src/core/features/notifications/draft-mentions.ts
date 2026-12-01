import { NotFoundError } from '../../shared/errors'

export type DraftMention = {
  id: string
  flowId: string
  flowTitle: string
  stepId: string
  author: string | null
  createdAt: string
  readAt: string | null
}

const mentionedDraft = `
  FROM draft_mention_notifications n
  JOIN draft_step_comments c ON c.id = n.comment_id
  JOIN draft_step_threads t ON t.id = c.thread_id
  JOIN flow_steps s ON s.id = t.step_id
  JOIN flow_revisions r ON r.id = s.revision_id AND r.state = 'draft'
  JOIN flows f ON f.id = r.flow_id
  WHERE f.workspace_id = ? AND n.operator_id = ?
`

export class DraftMentions {
  constructor(private db: D1Database) {}

  // The flow module includes this statement in the comment's transaction.
  prepareDelivery(commentId: string, operatorId: string) {
    return this.db.prepare(`
      INSERT INTO draft_mention_notifications (comment_id, operator_id)
      SELECT id, ? FROM draft_step_comments WHERE id = ?
    `).bind(operatorId, commentId)
  }

  async read(workspaceId: string, operatorId: string) {
    const { results } = await this.db.prepare(`
      SELECT n.comment_id AS id, f.id AS flowId, f.title AS flowTitle, s.stable_id AS stepId,
        (SELECT display_name FROM operators WHERE id = c.author_id AND workspace_id = f.workspace_id) AS author,
        c.created_at AS createdAt, n.read_at AS readAt
      ${mentionedDraft}
      ORDER BY n.read_at IS NOT NULL, c.created_at DESC, c.id DESC LIMIT 50
    `).bind(workspaceId, operatorId).all<DraftMention>()
    return results
  }

  async acknowledge(workspaceId: string, operatorId: string, id: string) {
    const row = await this.db.prepare(`
      UPDATE draft_mention_notifications SET read_at = COALESCE(read_at, ?)
      WHERE comment_id IN (SELECT n.comment_id ${mentionedDraft} AND n.comment_id = ?)
      RETURNING comment_id
    `).bind(new Date().toISOString(), workspaceId, operatorId, id).first()
    if (!row) throw new NotFoundError('This mention is not yours.')
  }
}
