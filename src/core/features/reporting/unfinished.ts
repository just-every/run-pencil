/** Submissions kept out of every other count until a person releases or deletes them. */
export async function heldResponses(db: D1Database, workspaceId: string, flowId: string, revisionId?: string) {
  return (await db.prepare(`SELECT COUNT(*) AS held FROM responses WHERE workspace_id=? AND flow_id=? AND state='quarantined'
    AND source!='imported' AND is_test=0 AND (? IS NULL OR revision_id=?)`)
    .bind(workspaceId, flowId, revisionId ?? null, revisionId ?? null).first<{ held: number }>())!.held
}

/** Where sessions without a completed response stopped, by revision and step.
 * The drop-off counters only learn of a session when it expires after 30 days,
 * so this adds the retained sessions that are still unfinished now. Counts only. */
export async function unfinishedSessions(db: D1Database, workspaceId: string, flowId: string, revisionId?: string) {
  const revision = revisionId ? ' AND v.id=?' : ''
  const published = `flow_revisions v JOIN flows f ON f.id=v.flow_id AND f.workspace_id=? WHERE v.flow_id=? AND v.state='published'${revision}`
  const selected = [workspaceId, flowId, ...(revisionId ? [revisionId] : [])]
  return (await db.prepare(`SELECT revisionId, stepId, SUM(count) AS count FROM (
      SELECT s.revision_id AS revisionId, s.furthest_step_id AS stepId, COUNT(*) AS count FROM respondent_sessions s
        WHERE s.completed_at IS NULL AND s.metric_folded_at IS NULL AND s.revision_id IN (SELECT v.id FROM ${published}) GROUP BY 1, 2
      UNION ALL SELECT m.revision_id, m.step_stable_id, m.dropped FROM revision_step_metric_counters m
        WHERE m.dropped>0 AND m.revision_id IN (SELECT v.id FROM ${published})
    ) GROUP BY 1, 2`).bind(...selected, ...selected).all<{ revisionId: string; stepId: string | null; count: number }>()).results
}
