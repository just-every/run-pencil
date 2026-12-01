import { FlowClosedError, NotFoundError } from '../../shared/errors'

type PublicExperiment = {
  id: string; flowId: string; title: string; status: string; startsPerVariant: number; windowMinutes: number
  baselineId: string; variantId: string; baselineStarts: number; variantStarts: number; winnerId: string | null
  baselineOpen: number; variantOpen: number; publicCurrent: number
}
export type ExperimentAssignment = { id: string; revisionId: string; flowId: string; slot: number; windowMinutes: number }

async function readExperiment(db: D1Database, slug: string, id: string) {
  const row = await db.prepare(`
    SELECT e.id, f.id AS flowId, f.title, f.status, e.starts_per_variant AS startsPerVariant, e.window_minutes AS windowMinutes,
      e.baseline_revision_id AS baselineId, e.variant_revision_id AS variantId, e.baseline_starts AS baselineStarts,
      e.variant_starts AS variantStarts, e.winner_revision_id AS winnerId,
      r.admission_closed_at IS NULL AS baselineOpen, v.admission_closed_at IS NULL AS variantOpen,
      EXISTS (SELECT 1 FROM flow_revisions c WHERE c.flow_id = f.id AND c.is_current = 1
        AND c.state = 'published' AND json_extract(c.form_settings_json, '$.access') IS NULL) AS publicCurrent
    FROM completion_experiments e JOIN flows f ON f.id = e.flow_id
    JOIN flow_revisions r ON r.id = e.baseline_revision_id JOIN flow_revisions v ON v.id = e.variant_revision_id
    WHERE f.slug = ? AND e.id = ?
  `).bind(slug, id).first<PublicExperiment>()
  if (!row || row.status === 'archived') throw new NotFoundError('This experiment link is unavailable.')
  return row
}

function unavailable(row: PublicExperiment, slug: string) {
  const armOpen = row.winnerId === row.baselineId ? row.baselineOpen : row.winnerId === row.variantId ? row.variantOpen : row.baselineOpen && row.variantOpen
  if (row.status !== 'open' || !armOpen || !row.publicCurrent) {
    return { slug, title: row.title, message: 'This experiment link is closed.' }
  }
  if (!row.winnerId && row.baselineStarts + row.variantStarts === 2 * row.startsPerVariant) {
    return { slug, title: row.title, message: 'This experiment has reached its enrollment target.' }
  }
}

export async function completionExperimentEntry(db: D1Database, slug: string, id: string) {
  const row = await readExperiment(db, slug, id)
  const closed = unavailable(row, slug)
  return closed ? { state: 'closed' as const, flow: closed } : { state: 'experiment' as const, title: row.title }
}

export async function chooseExperimentAssignment(db: D1Database, slug: string, id: string): Promise<ExperimentAssignment> {
  const row = await readExperiment(db, slug, id)
  const closed = unavailable(row, slug)
  if (closed) throw new FlowClosedError(closed)
  // Randomize the order of each pair. The second slot always goes to the other arm.
  const baseline = row.baselineStarts === row.variantStarts
    ? crypto.getRandomValues(new Uint8Array(1))[0] < 128
    : row.baselineStarts < row.variantStarts
  return { id, revisionId: row.winnerId ?? (baseline ? row.baselineId : row.variantId), flowId: row.flowId,
    slot: row.baselineStarts + row.variantStarts, windowMinutes: row.windowMinutes }
}

// The session insert compares the slot read before loading the revision. A competing
// start can advance that slot only once, and the caller re-reads before retrying.
export const experimentAdmissionSql = `
  EXISTS (SELECT 1 FROM completion_experiments e
    WHERE e.id = ? AND e.flow_id = f.id AND f.status = 'open'
      AND EXISTS (SELECT 1 FROM flow_revisions c WHERE c.flow_id = f.id AND c.is_current = 1
        AND c.state = 'published' AND json_extract(c.form_settings_json, '$.access') IS NULL)
      AND (e.winner_revision_id = r.id OR (
        e.winner_revision_id IS NULL AND e.baseline_starts + e.variant_starts = ?
        AND e.baseline_starts + e.variant_starts < 2 * e.starts_per_variant
        AND r.id IN (e.baseline_revision_id, e.variant_revision_id)
        AND NOT EXISTS (SELECT 1 FROM flow_revisions arm
          WHERE arm.id IN (e.baseline_revision_id, e.variant_revision_id) AND arm.admission_closed_at IS NOT NULL)
      )))
`

export function experimentEnrollmentStatements(db: D1Database, experiment: ExperimentAssignment, session: { id: string; revisionId: string; createdAt: string }) {
  const endsAt = new Date(Date.parse(session.createdAt) + experiment.windowMinutes * 60_000).toISOString()
  return [
    db.prepare(`INSERT INTO completion_experiment_sessions (session_id, experiment_id, ends_at)
      SELECT s.id, e.id, ? FROM respondent_sessions s JOIN completion_experiments e ON e.id = ?
      WHERE s.id = ? AND e.winner_revision_id IS NULL`).bind(endsAt, experiment.id, session.id),
    db.prepare(`UPDATE completion_experiments SET
      baseline_starts = baseline_starts + (baseline_revision_id = ?),
      variant_starts = variant_starts + (variant_revision_id = ?),
      stops_at = CASE WHEN baseline_starts + variant_starts + 1 = 2 * starts_per_variant THEN ? ELSE stops_at END
      WHERE id = ? AND EXISTS (SELECT 1 FROM completion_experiment_sessions WHERE session_id = ? AND experiment_id = ?)`)
      .bind(session.revisionId, session.revisionId, endsAt, experiment.id, session.id, experiment.id),
  ]
}
