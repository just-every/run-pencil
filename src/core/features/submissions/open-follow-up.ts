import { unrefundedResponseSql } from '../payments/admission'

/** Run inside the admission transaction, after answers exist. Snapshot the lowest matching score. */
export function openScoreFollowUp(db: D1Database, responseId: string, now: string, gate = '1', ...bindings: string[]) {
  return db.prepare(`INSERT INTO submission_workflows
    (response_id, status_id, assignee_id, version, updated_at, follow_up_metric, follow_up_score, due_at)
    SELECT r.id, 'new', o.id, 1, ?, f.follow_up_metric, MIN(json_extract(a.value_json,'$')),
      strftime('%Y-%m-%dT%H:%M:%fZ', ?, '+' || f.follow_up_hours || ' hours')
    FROM responses r JOIN flows f ON f.id=r.flow_id AND f.workspace_id=r.workspace_id
    JOIN operators o ON o.id=f.follow_up_assignee AND o.workspace_id=f.workspace_id
    JOIN flow_steps s ON s.revision_id=r.revision_id AND s.question_type=f.follow_up_metric
    JOIN response_answers a ON a.response_id=r.id AND a.step_id=s.stable_id
    WHERE r.id=? AND ${unrefundedResponseSql('r')} AND ${gate}
      AND json_type(a.value_json)='integer' AND json_extract(a.value_json,'$')<=f.follow_up_threshold
    GROUP BY r.id
    ON CONFLICT(response_id) DO UPDATE SET assignee_id=excluded.assignee_id, version=version+1,
      updated_at=excluded.updated_at, follow_up_metric=excluded.follow_up_metric,
      follow_up_score=excluded.follow_up_score, due_at=excluded.due_at WHERE due_at IS NULL`).bind(now, now, responseId, ...bindings)
}
