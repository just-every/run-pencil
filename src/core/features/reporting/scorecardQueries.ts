import { ValidationError } from '../../shared/errors'
import { observedCategoryLimit } from './crosstabDimensions'
import { responseScope } from './scope'
import { answerValid } from './trendQueries'
import type { TrendPeriod, TrendUnit } from './trendPeriods'
import type { ScorecardBucket } from './scorecardModel'

export type ScorecardInput = {
  db: D1Database
  workspaceId: string
  flowId: string
  cutoff: string
  stableStepId: string
  revisionId?: string
  from: string
  to: string
  unit: TrendUnit
  breakdown?: string
}

type ScoreRow = ScorecardBucket & { period: number; invalid: number }
type GroupBucket = ScorecardBucket & { cohort: string | null }
type GroupRow = Omit<GroupBucket, 'answer'> & { answer: number | null }
type RateRow = { period: number; invited: number; responded: number }
const calendar = `periods AS (
  SELECT CAST(key AS INTEGER) AS period, json_extract(value,'$.startAt') AS startAt,
    json_extract(value,'$.endAt') AS endAt FROM json_each(?)
)`

function groupDimension(breakdown?: string) {
  if (!breakdown) return { value: 'NULL', join: '', bindings: [] }
  if (breakdown === 'channel') return {
    value: `json_quote(CASE WHEN l.id IS NOT NULL THEN COALESCE(json_extract(l.policy_json,'$.channel'),'email')
      ELSE COALESCE(c.channel,'unknown') END)`,
    join: `LEFT JOIN response_collector rc ON rc.response_id=r.id
      LEFT JOIN collectors c ON c.id=rc.collector_id AND c.flow_id=r.flow_id
      LEFT JOIN invitation_participants ip ON ip.id=r.participant_id AND ip.workspace_id=r.workspace_id AND ip.revision_id=r.revision_id
      LEFT JOIN invitation_launches l ON l.id=ip.launch_id AND l.workspace_id=r.workspace_id AND l.revision_id=r.revision_id`,
    bindings: [],
  }
  return {
    value: `CASE h.type WHEN 'integer' THEN json_quote(CAST(h.value AS REAL)) WHEN 'real' THEN json_quote(h.value)
      WHEN 'true' THEN 'true' WHEN 'false' THEN 'false' WHEN 'text' THEN json_quote(h.value) END`,
    join: `LEFT JOIN json_each(v.form_settings_json,'$.hiddenFields') field ON json_extract(field.value,'$.id')=?
      LEFT JOIN json_each(r.response_context_json,'$.hidden') h ON h.key=json_extract(field.value,'$.id')`,
    bindings: [breakdown.slice('hidden:'.length)],
  }
}

/** Grouped counts only. Invitation cohorts use the first confirmed send and count a participant once. */
export async function scorecardCounts(input: ScorecardInput & { type: string; periods: TrendPeriod[]; threshold: number }) {
  const { db, workspaceId, flowId, stableStepId, cutoff, type, breakdown, revisionId, threshold } = input
  const periods = JSON.stringify(input.periods.map(({ startAt, endAt }) => ({ startAt, endAt })))
  const scope = responseScope(workspaceId, flowId, { revisionId }, cutoff)
  const dimension = groupDimension(breakdown)
  const evidence = (join: string) => `FROM periods p JOIN responses r ON r.completed_at>=p.startAt AND r.completed_at<p.endAt
    JOIN flow_revisions v ON v.id=r.revision_id AND v.flow_id=r.flow_id AND v.state='published' AND v.published_at<=?
    JOIN flow_steps s ON s.revision_id=v.id AND s.stable_id=? AND s.kind='question'
    JOIN response_answers a ON a.response_id=r.id AND a.step_id=s.stable_id
    ${join}
    WHERE ${scope.where} AND s.question_type=?`
  const answer = `CASE WHEN (${answerValid(type)}) THEN json_extract(a.value_json,'$') END`
  const scores = db.prepare(`WITH ${calendar}
    SELECT p.period, ${answer} AS answer, COUNT(*) AS count, (${answer}) IS NULL AS invalid
    ${evidence('')}
    GROUP BY p.period, answer`).bind(periods, cutoff, stableStepId, ...scope.bindings, type)
  const rates = db.prepare(`WITH ${calendar}, sent AS (
    SELECT ip.id, ip.revision_id, MIN(attempt.created_at) AS sentAt
    FROM flow_revisions v
    JOIN flow_steps s ON s.revision_id=v.id AND s.stable_id=? AND s.kind='question' AND s.question_type=?
    JOIN invitation_launches l ON l.revision_id=v.id AND l.workspace_id=?
    JOIN invitation_participants ip ON ip.launch_id=l.id AND ip.revision_id=v.id AND ip.workspace_id=l.workspace_id
    JOIN mail_deliveries d ON d.participant_id=ip.id AND d.kind='invitation'
    JOIN mail_delivery_attempts attempt ON attempt.delivery_id=d.id AND attempt.event='sent' AND attempt.created_at<=?
    WHERE v.flow_id=? AND v.state='published' AND v.published_at<=? ${revisionId ? 'AND v.id=?' : ''}
    GROUP BY ip.id
  )
  SELECT p.period, COUNT(*) AS invited, COUNT(r.id) AS responded
  FROM periods p JOIN sent ON sent.sentAt>=p.startAt AND sent.sentAt<p.endAt
  LEFT JOIN responses r ON r.participant_id=sent.id AND r.revision_id=sent.revision_id
    AND r.workspace_id=? AND r.flow_id=? AND r.source='invitation' AND r.state='released'
    AND r.completed_at>=sent.sentAt AND r.completed_at<=? AND r.released_at<=?
  GROUP BY p.period`).bind(periods, stableStepId, type, workspaceId, cutoff, flowId, cutoff,
    ...(revisionId ? [revisionId] : []), workspaceId, flowId, cutoff, cutoff)
  const statements = [scores, rates]
  if (breakdown) {
    // Return only displayable buckets plus one total for complementary suppression.
    statements.push(db.prepare(`WITH ${calendar}, buckets AS (
      SELECT ${dimension.value} AS cohort, ${answer} AS answer, COUNT(*) AS count
      ${evidence(dimension.join)}
      GROUP BY cohort, answer
    ), cohorts AS (SELECT cohort, SUM(count) AS answered FROM buckets GROUP BY cohort),
    visible AS (SELECT cohort FROM cohorts WHERE answered>=? ORDER BY cohort LIMIT ${observedCategoryLimit + 1})
    SELECT b.cohort, b.answer, b.count FROM visible c JOIN buckets b ON b.cohort IS c.cohort
    UNION ALL
    SELECT NULL, NULL, COALESCE(SUM(answered),0) FROM cohorts WHERE answered<?`)
      .bind(periods, cutoff, stableStepId, ...dimension.bindings, ...scope.bindings, type, threshold, threshold))
  }
  const [scoreRows, rateRows, groupRows] = await db.batch<ScoreRow | RateRow | GroupRow>(statements)
  const groups: GroupBucket[] = []
  let withheldAnswers = 0
  for (const row of (groupRows?.results ?? []) as GroupRow[]) {
    if (row.answer === null) withheldAnswers += row.count
    else groups.push({ ...row, answer: row.answer })
  }
  if (new Set(groups.map(row => row.cohort)).size > observedCategoryLimit) {
    throw new ValidationError(`This breakdown has more than ${observedCategoryLimit} groups at or above the disclosure threshold. Narrow the date range or choose another field.`)
  }
  return { scores: scoreRows.results as ScoreRow[], rates: rateRows.results as RateRow[], groups, withheldAnswers }
}
