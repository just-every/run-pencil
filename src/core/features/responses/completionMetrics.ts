/** Final path validation proves visits even when individual progress events are absent. */
export function completionMetricStatements(binding: D1Database, input: { revisionId: string; responseId: string; sessionId: string; reachedStepIds: string[]; completedAt: string }) {
  return input.reachedStepIds.map(stepId => binding.prepare(`INSERT INTO revision_step_metric_counters (id, revision_id, step_stable_id, reached, dropped, created_at, updated_at)
    SELECT ?, ?, ?, 1, 0, ?, ? WHERE EXISTS (SELECT 1 FROM responses WHERE id = ?)
    AND NOT EXISTS (SELECT 1 FROM respondent_session_step_events WHERE session_id = ? AND step_stable_id = ?)
    ON CONFLICT(revision_id, step_stable_id) DO UPDATE SET reached = reached + 1, updated_at = excluded.updated_at`
  ).bind(`step-metric-${input.revisionId}-${stepId}`, input.revisionId, stepId, input.completedAt, input.completedAt, input.responseId, input.sessionId, stepId))
}

/** Measure the last observed question only when it matches the validated submission path. */
export function finalStepTimingStatement(db: D1Database, input: { responseId: string; sessionId: string; lastStepId?: string; completedAt: string }) {
  return db.prepare(`INSERT INTO response_final_step_timing (response_id, revision_id, step_stable_id, milliseconds)
    SELECT response.id, session.revision_id, event.step_stable_id,
      ROUND((julianday(?) - julianday(event.created_at)) * 86400000)
    FROM responses response
    JOIN respondent_sessions session ON session.id = response.session_id
    JOIN respondent_session_step_events event ON event.session_id = session.id AND event.step_stable_id = session.furthest_step_id
    JOIN flow_steps step ON step.revision_id = session.revision_id AND step.stable_id = event.step_stable_id
    WHERE response.id = ? AND session.id = ? AND step.stable_id = ? AND step.kind = 'question'
      AND event.created_at = session.updated_at
      AND ROUND((julianday(?) - julianday(event.created_at)) * 86400000) BETWEEN 1000 AND 1800000`)
    .bind(input.completedAt, input.responseId, input.sessionId, input.lastStepId ?? null, input.completedAt)
}
