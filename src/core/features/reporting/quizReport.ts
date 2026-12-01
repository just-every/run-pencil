import { NotFoundError } from '../../shared/errors'
import { formSettings } from '../../shared/hiddenFields'
import type { LedgerFilter } from './repository'
import { responseScope } from './scope'

const scoreBuckets = 100

export async function quizReport(db: D1Database, workspaceId: string, flowId: string, revisionId: string, filter: LedgerFilter) {
  const revision = await db.prepare(`SELECT v.form_settings_json AS settings FROM flow_revisions v JOIN flows f ON f.id = v.flow_id
    WHERE v.id = ? AND f.id = ? AND f.workspace_id = ? AND v.state = 'published'`).bind(revisionId, flowId, workspaceId).first<{ settings: string }>()
  const quiz = revision && formSettings(revision.settings).quiz
  if (!quiz) throw new NotFoundError('This quiz is not available on the selected revision.')
  const cutoff = new Date().toISOString()
  const scope = responseScope(workspaceId, flowId, { ...filter, revisionId }, cutoff, 'released')
  const cte = `WITH scored AS (SELECT json_extract(r.response_context_json, '$.quiz') AS quiz
    FROM responses r WHERE ${scope.where} AND json_type(r.response_context_json, '$.quiz.score') = 'integer')`
  const query = (sql: string) => db.prepare(`${cte} ${sql}`).bind(...scope.bindings)
  const [totals, scores, correctness, outcomes, steps] = await db.batch([
    query("SELECT COUNT(*) AS scored, COUNT(CASE WHEN json_extract(quiz, '$.passed') = 1 THEN 1 END) AS passed FROM scored"),
    query(`SELECT json_extract(quiz, '$.score') AS score, COUNT(*) AS count FROM scored GROUP BY score ORDER BY count DESC, score LIMIT ${scoreBuckets}`),
    query(`SELECT json_extract(j.value, '$.stepId') AS stepId, COUNT(*) AS answered,
      SUM(json_extract(j.value, '$.correct')) AS correct FROM scored, json_each(quiz, '$.correctness') j GROUP BY stepId`),
    query("SELECT json_extract(quiz, '$.outcomeId') AS id, COUNT(*) AS count FROM scored GROUP BY id"),
    db.prepare("SELECT stable_id AS id, prompt FROM flow_steps WHERE revision_id = ? AND kind = 'question'").bind(revisionId),
  ])
  const { scored, passed } = totals.results[0] as { scored: number; passed: number }
  const distribution = (scores.results as Array<{ score: number; count: number }>).sort((a, b) => a.score - b.score)
  const questionCounts = new Map((correctness.results as Array<{ stepId: string; answered: number; correct: number }>).map(row => [row.stepId, row]))
  const prompts = new Map((steps.results as Array<{ id: string; prompt: string }>).map(row => [row.id, row.prompt]))
  const outcomeCounts = new Map((outcomes.results as Array<{ id: string | null; count: number }>).map(row => [row.id, row.count]))
  return {
    revisionId, cutoff, scored, distribution,
    otherScores: scored - distribution.reduce((total, row) => total + row.count, 0),
    ...(quiz.mode === 'graded' ? {
      mode: quiz.mode, passPoints: quiz.passPoints, passed, passRate: scored ? passed / scored : null,
      correctness: quiz.questions.map(({ stepId }) => ({
        stepId, prompt: prompts.get(stepId) ?? '', answered: questionCounts.get(stepId)?.answered ?? 0, correct: questionCounts.get(stepId)?.correct ?? 0,
      })),
    } : {
      mode: quiz.mode, outcomes: quiz.outcomes.map(outcome => ({ ...outcome, count: outcomeCounts.get(outcome.id) ?? 0 })),
      noOutcome: outcomeCounts.get(null) ?? 0,
    }),
  }
}
export type QuizReport = Awaited<ReturnType<typeof quizReport>>
