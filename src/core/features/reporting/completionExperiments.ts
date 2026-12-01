import { ulid } from 'ulid'
import { experimentalRevisionGraph, type FlowRepository } from '../flows'
import { ConflictError, NotFoundError, ValidationError } from '../../shared/errors'
import { completionExperimentParameter, type CompletionExperiment, type CompletionExperimentInput, type CompletionProposal, type ExperimentArm } from '../../shared/completionExperiments'
import { ReportingRepository } from './repository'

type ExperimentRow = {
  id: string; prompt: string; startsPerVariant: number; windowMinutes: number; stopsAt: string | null
  baselineId: string; baselineNumber: number; baselineStarts: number; baselineCompletions: number
  variantId: string; variantNumber: number; variantStarts: number; variantCompletions: number
  winnerRevisionId: string | null; legacyCounts: number
}

const eligibleRevision = (alias: 'r' | 'v') => `${alias}.state = 'published' AND ${alias}.admission_closed_at IS NULL
  AND ${alias}.deadline_at IS NULL AND ${alias}.target_completed_responses IS NULL
  AND json_extract(${alias}.form_settings_json, '$.access') IS NULL
  AND NOT EXISTS (SELECT 1 FROM flow_steps pay WHERE pay.revision_id = ${alias}.id AND pay.kind = 'payment')`

async function proposals(db: D1Database, flowId: string, input?: CompletionExperimentInput) {
  const rows = await db.prepare(`
    SELECT s.stable_id AS questionId, s.prompt, m.reached, m.dropped,
      r.id AS baselineRevisionId, r.number AS baselineNumber,
      (SELECT json_group_array(json_object('id', v.id, 'number', v.number))
        FROM flow_revisions v JOIN flow_steps edit ON edit.revision_id = v.id AND edit.stable_id = s.stable_id
        WHERE v.flow_id = r.flow_id AND v.number > r.number AND ${eligibleRevision('v')}
          AND edit.required = 0 AND edit.prompt = s.prompt AND edit.question_type = s.question_type
          AND NOT EXISTS (SELECT 1 FROM completion_experiments e WHERE e.flow_id = v.flow_id
                          AND e.baseline_revision_id = r.id AND e.variant_revision_id = v.id)) AS variantJson
    FROM flow_revisions r
    JOIN revision_step_metric_counters m ON m.revision_id = r.id
    JOIN flow_steps s ON s.revision_id = r.id AND s.stable_id = m.step_stable_id
    WHERE r.flow_id = ? AND ${eligibleRevision('r')} AND s.kind = 'question' AND s.required = 1
      AND s.question_type IN ('short_text', 'long_text')
      AND (? IS NULL OR (r.id = ? AND s.stable_id = ?))
      AND m.reached >= 5 AND m.dropped <= m.reached AND m.dropped * 1.0 / m.reached >= 0.3
    ORDER BY m.dropped * 1.0 / m.reached DESC, m.dropped DESC, r.number DESC, s.position
    LIMIT 10
  `).bind(flowId, input?.baselineRevisionId ?? null, input?.baselineRevisionId ?? null, input?.questionId ?? null).all<Omit<CompletionProposal, 'variants'> & { variantJson: string }>()
  return rows.results.map(({ variantJson, ...proposal }): CompletionProposal => ({ ...proposal, variants: JSON.parse(variantJson) }))
}

async function eligibleProposals(db: D1Database, flows: FlowRepository, flowId: string) {
  const suggested = await proposals(db, flowId)
  return Promise.all(suggested.map(async proposal => {
    if (!proposal.variants.length) return proposal
    const baseline = await experimentalRevisionGraph(flows, proposal.baselineRevisionId, proposal.questionId)
    const variants = await Promise.all(proposal.variants.map(async revision =>
      await experimentalRevisionGraph(flows, revision.id, proposal.questionId) === baseline ? revision : undefined))
    return { ...proposal, variants: variants.filter(revision => revision !== undefined) }
  }))
}

function arm(revisionId: string, revisionNumber: number, starts: number, completions: number, ready: boolean): ExperimentArm {
  if (!ready) return { revisionId, revisionNumber, starts, result: null }
  const rate = completions / starts
  const z = 1.959963984540054
  const weight = 1 + z ** 2 / starts
  const center = (rate + z ** 2 / (2 * starts)) / weight
  const margin = z * Math.sqrt((rate * (1 - rate) + z ** 2 / (4 * starts)) / starts) / weight
  return { revisionId, revisionNumber, starts, result: { completions, rate, interval: { lower: Math.max(0, center - margin), upper: Math.min(1, center + margin) } } }
}

export async function completionExperiments(db: D1Database, flows: FlowRepository, workspaceId: string, flowId: string) {
  const flow = await new ReportingRepository(db).flow(workspaceId, flowId)
  if (!flow) throw new NotFoundError('This form is unavailable.')
  const [suggested, experiments] = await Promise.all([eligibleProposals(db, flows, flowId), db.prepare(`
    SELECT e.id, s.prompt, e.starts_per_variant AS startsPerVariant, e.window_minutes AS windowMinutes,
      CASE WHEN e.baseline_starts = e.starts_per_variant AND e.variant_starts = e.starts_per_variant
        THEN e.stops_at END AS stopsAt,
      e.winner_revision_id AS winnerRevisionId,
      e.baseline_completions + e.variant_completions AS legacyCounts,
      r.id AS baselineId, r.number AS baselineNumber, e.baseline_starts AS baselineStarts, (SELECT COUNT(*) FROM completion_experiment_responses x JOIN responses response ON response.id = x.response_id
        WHERE x.experiment_id = e.id AND response.revision_id = r.id AND response.state = 'released' AND response.released_at < x.ends_at) AS baselineCompletions,
      v.id AS variantId, v.number AS variantNumber, e.variant_starts AS variantStarts, (SELECT COUNT(*) FROM completion_experiment_responses x JOIN responses response ON response.id = x.response_id
        WHERE x.experiment_id = e.id AND response.revision_id = v.id AND response.state = 'released' AND response.released_at < x.ends_at) AS variantCompletions
    FROM completion_experiments e
    JOIN flow_revisions r ON r.id = e.baseline_revision_id
    JOIN flow_revisions v ON v.id = e.variant_revision_id
    JOIN flow_steps s ON s.revision_id = r.id AND s.stable_id = e.question_id
    WHERE e.flow_id = ? ORDER BY e.approved_at DESC, e.id DESC LIMIT 20
  `).bind(flowId).all<ExperimentRow>()])
  const now = new Date().toISOString()
  return {
    proposals: suggested,
    experiments: experiments.results.map((row): CompletionExperiment => {
      const state = row.winnerRevisionId ? 'decided' : !row.stopsAt ? 'enrolling' : row.stopsAt > now ? 'observing' : 'ready'
      const ready = !row.legacyCounts && (state === 'ready' || state === 'decided')
      return {
        id: row.id, path: `/f/${encodeURIComponent(flow.slug)}?${completionExperimentParameter}=${row.id}`, prompt: row.prompt,
        startsPerVariant: row.startsPerVariant, windowMinutes: row.windowMinutes, stopsAt: row.stopsAt, state, winnerRevisionId: row.winnerRevisionId,
        resultsUnavailable: row.legacyCounts > 0,
        baseline: arm(row.baselineId, row.baselineNumber, row.baselineStarts, row.baselineCompletions, ready),
        variant: arm(row.variantId, row.variantNumber, row.variantStarts, row.variantCompletions, ready),
      }
    }),
  }
}

export async function approveCompletionExperiment(db: D1Database, flows: FlowRepository, actor: { workspaceId: string; operatorId: string }, flowId: string, input: CompletionExperimentInput) {
  if (!await new ReportingRepository(db).flow(actor.workspaceId, flowId)) throw new NotFoundError('This form is unavailable.')
  const proposal = (await proposals(db, flowId, input))[0]
  if (!proposal?.variants.some(revision => revision.id === input.variantRevisionId)) {
    throw new ValidationError('Choose a published revision of this form that makes the suggested question optional.')
  }
  const [baseline, variant] = await Promise.all([
    experimentalRevisionGraph(flows, input.baselineRevisionId, input.questionId),
    experimentalRevisionGraph(flows, input.variantRevisionId, input.questionId),
  ])
  if (!baseline || baseline !== variant) throw new ValidationError('Publish a variant whose only change is making the suggested question optional.')

  const now = new Date().toISOString()
  const id = ulid()
  const result = await db.prepare(`
    INSERT INTO completion_experiments (id, flow_id, baseline_revision_id, variant_revision_id, question_id, starts_per_variant, window_minutes, approved_by, approved_at)
    SELECT ?, f.id, r.id, v.id, ?, ?, ?, ?, ?
    FROM flows f JOIN flow_revisions r ON r.flow_id = f.id JOIN flow_revisions v ON v.flow_id = f.id
    WHERE f.id = ? AND f.workspace_id = ? AND f.status = 'open' AND r.id = ? AND v.id = ?
      AND ${eligibleRevision('r')} AND ${eligibleRevision('v')}
    ON CONFLICT(flow_id, baseline_revision_id, variant_revision_id) DO NOTHING
  `).bind(id, input.questionId, input.startsPerVariant, input.windowMinutes, actor.operatorId, now,
    flowId, actor.workspaceId, input.baselineRevisionId, input.variantRevisionId).run()
  if (!result.meta.changes) throw new ConflictError('The form is closed, the revisions are unavailable, or this comparison already exists.')
  return { id }
}

export async function chooseCompletionWinner(db: D1Database, actor: { workspaceId: string; operatorId: string }, flowId: string, experimentId: string, revisionId: string) {
  if (!await new ReportingRepository(db).flow(actor.workspaceId, flowId)) throw new NotFoundError('This form is unavailable.')
  const now = new Date().toISOString()
  const result = await db.prepare(`
    UPDATE completion_experiments SET winner_revision_id = ?, chosen_by = ?, chosen_at = ?
    WHERE id = ? AND flow_id = ? AND winner_revision_id IS NULL AND stops_at <= ?
      AND baseline_starts = starts_per_variant AND variant_starts = starts_per_variant
      AND baseline_completions = 0 AND variant_completions = 0
      AND ? IN (baseline_revision_id, variant_revision_id)
      AND EXISTS (SELECT 1 FROM flows f WHERE f.id = completion_experiments.flow_id AND f.workspace_id = ?)
  `).bind(revisionId, actor.operatorId, now, experimentId, flowId, now, revisionId, actor.workspaceId).run()
  if (!result.meta.changes) throw new ConflictError('Choose one of this experiment’s revisions after its stopping point. A saved choice is final.')
}
