import type { ChoiceOption, FlowStep } from '../../app/api'
import { hasStraightLinedMatrix, isLikelyGibberish, openTextAnswers, responseQualityChecks as checks, type ResponseQualitySettings } from '../../shared/responseQuality'
import { admittedResponseSql } from '../payments/admission'

const historyLimit = 100
const minimumTimingSamples = 5
const fastCompletionDivisor = 4
const minimumRepeatedTextLength = 12
// Leave room under D1's per-value limit even when every character needs JSON escaping.
const textAnswersPerBinding = 24
// Match JavaScript's trim() when comparing retained answers in SQLite.
const surroundingWhitespace = 'char(9,10,11,12,13,32,160,5760,8192,8193,8194,8195,8196,8197,8198,8199,8200,8201,8202,8232,8233,8239,8287,12288,65279)'

export function submissionQuality(input: {
  settings?: ResponseQualitySettings
  steps: FlowStep[]
  choices: ChoiceOption[]
  answers: Array<{ stepId: string; value: unknown }>
  abuseReason: 'honeypot' | 'minimum-fill-time' | null
}) {
  const { settings, steps, choices, answers, abuseReason } = input
  const text = settings?.repeatedText || settings?.gibberish ? openTextAnswers(steps, answers) : []
  const localReasons: string[] = abuseReason ? [abuseReason] : []
  if (settings?.straightLining && hasStraightLinedMatrix(steps, choices, answers)) localReasons.push(checks.straightLining.reason)
  if (settings?.gibberish && text.some(answer => isLikelyGibberish(answer.text))) localReasons.push(checks.gibberish.reason)
  return {
    reason: localReasons.join(',') || null,
    fastCompletion: settings?.fastCompletion === true,
    repeatedText: settings?.repeatedText ? text.filter(answer => answer.text.trim().length >= minimumRepeatedTextLength) : [],
  }
}

// Evaluate the historical checks in the response INSERT so a concurrent submit
// can see an earlier committed answer and cannot also count as its first use.
export function submissionQualitySql(quality: ReturnType<typeof submissionQuality>, scope: { workspaceId: string; flowId: string; elapsed: number }) {
  if (!quality.fastCompletion && !quality.repeatedText.length) return { cte: 'review(reason) AS (VALUES (?))', bindings: [quality.reason] }
  const reasons = ["COALESCE(?, '')"]
  const candidateQueries: string[] = []
  const bindings: unknown[] = [scope.workspaceId, scope.flowId, quality.reason]
  const candidateBindings: string[] = []
  if (quality.fastCompletion) {
    reasons.push(`CASE WHEN ? * ${fastCompletionDivisor} < (
      SELECT AVG(duration) FROM (
        SELECT duration, ROW_NUMBER() OVER (ORDER BY duration) AS position, COUNT(*) OVER () AS total
        FROM quality_history WHERE duration > 0
      ) WHERE total >= ${minimumTimingSamples} AND position IN ((total + 1) / 2, (total + 2) / 2)
    ) THEN ',${checks.fastCompletion.reason}' ELSE '' END`)
    bindings.push(scope.elapsed)
  }
  if (quality.repeatedText.length) {
    const normalized = (value: string) => `LOWER(TRIM(${value}, ${surroundingWhitespace}))`
    for (let offset = 0; offset < quality.repeatedText.length; offset += textAnswersPerBinding) {
      candidateQueries.push(`SELECT json_extract(value, '$.stepId'), ${normalized("json_extract(value, '$.text')")} FROM json_each(?)`)
      candidateBindings.push(JSON.stringify(quality.repeatedText.slice(offset, offset + textAnswersPerBinding)))
    }
    reasons.push(`CASE WHEN EXISTS (
      SELECT 1 FROM quality_history h
      CROSS JOIN quality_candidates candidate
      CROSS JOIN response_answers a ON a.response_id = h.id AND a.step_id = candidate.step_id
      CROSS JOIN flow_steps step ON step.revision_id = h.revision_id AND step.stable_id = a.step_id
      WHERE json_type(a.value_json) = 'text'
        AND step.question_type IN ('short_text', 'long_text')
        AND ${normalized("json_extract(a.value_json, '$')")} = candidate.normalized_text
    ) THEN ',${checks.repeatedText.reason}' ELSE '' END`)
  }
  return {
    cte: `${candidateQueries.length ? `quality_candidates(step_id, normalized_text) AS MATERIALIZED (${candidateQueries.join(' UNION ALL ')}), ` : ''}quality_history AS MATERIALIZED (
      SELECT prior.id, prior.revision_id, prior.completion_milliseconds AS duration
      FROM responses prior
      WHERE prior.workspace_id = ? AND prior.flow_id = ? AND prior.source <> 'imported' AND ${admittedResponseSql('prior')}
      ORDER BY prior.completed_at DESC, prior.id DESC LIMIT ${historyLimit}
    ), review(reason) AS MATERIALIZED (SELECT NULLIF(TRIM(${reasons.join(' || ')}, ','), ''))`,
    bindings: [...candidateBindings, ...bindings],
  }
}

// Replacement of an unpaid checkout may add flags. Only an operator can clear a hold.
export function mergeQualityReasonsSql(existing: string, added: string) {
  return `NULLIF(TRIM(COALESCE(${existing}, '') || ',' || COALESCE((
    SELECT group_concat(value) FROM json_each('["' || REPLACE(COALESCE(${added}, ''), ',', '","') || '"]')
    WHERE value <> '' AND instr(',' || COALESCE(${existing}, '') || ',', ',' || value || ',') = 0
  ), ''), ','), '')`
}
