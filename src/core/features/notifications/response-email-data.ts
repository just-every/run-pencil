import { createDatabase } from '../../platform/db/repository'
import { evaluateCondition } from '../../shared/conditions'
import { variableAnswers } from '../../shared/calculationContext'
import { formSettings, hiddenAnswers, type ResponseContext } from '../../shared/hiddenFields'
import { FlowRepository, publicSteps, publicChoices, publicRules } from '../flows'
import { unpaidResponseSql } from '../payments/admission'
import { runtimeAnswerValue } from '../responses'

const sevenDays = 7 * 86_400_000
export const responseEmailEligible = `r.state='released' AND r.notification_eligible=1
  AND r.source IN ('direct','embed','invitation') AND NOT ${unpaidResponseSql('r.id')}`

// Even an older published response can only mail recipients on the current rule.
export const currentResponseEmailRecipient = (flow: string, rule: string, email: string) => `EXISTS (
  SELECT 1 FROM flows active JOIN flow_revisions cv ON cv.flow_id=active.id
    JOIN json_each(cv.form_settings_json,'$.responseEmails') cr
    JOIN json_each(cr.value,'$.recipients') recipient
  WHERE active.id=${flow} AND active.status<>'archived' AND cv.is_current=1 AND cv.state='published'
    AND json_extract(cr.value,'$.id')=${rule} AND lower(recipient.value)=${email}
)`
export const subscriptionCurrent = currentResponseEmailRecipient('s.flow_id', 's.rule_id', 's.email')

export async function readResponseEmailAnswers(db: D1Database, responseId: string) {
  return (await db.prepare('SELECT step_id AS stepId,value_json AS valueJson FROM response_answers WHERE response_id=?')
    .bind(responseId).all<{stepId: string; valueJson: string}>()).results
}

export async function readResponseEmailGraph(db: D1Database, revisionId: string) {
  const graph = await new FlowRepository(createDatabase(db), db).getRevisionGraph(revisionId)
  return { graph, steps: publicSteps(graph.steps), choices: publicChoices(graph.steps, graph.choices), branchRules: publicRules(graph.rules) }
}

export function responseEmailValues(answers: Awaited<ReturnType<typeof readResponseEmailAnswers>>, graph: Awaited<ReturnType<typeof readResponseEmailGraph>>['graph']) {
  const steps = new Map(graph.steps.map(step => [step.stableId, step]))
  return Object.fromEntries(answers.map(answer => [answer.stepId, runtimeAnswerValue(steps.get(answer.stepId), JSON.parse(answer.valueJson))]))
}

type Candidate = { id: string; revisionId: string; updatedAt: string; releasedAt: string; contextJson: string; settingsJson: string; paymentState: string | null }

export async function materializeResponseEmails(db: D1Database, now: string) {
  const { results } = await db.prepare(`SELECT r.id,r.revision_id AS revisionId,r.updated_at AS updatedAt,
      COALESCE(r.released_at,r.completed_at) AS releasedAt,r.response_context_json AS contextJson,v.form_settings_json AS settingsJson,
      (SELECT state FROM response_payments p WHERE p.response_id=r.id) AS paymentState
    FROM responses r JOIN flow_revisions v ON v.id=r.revision_id WHERE ${responseEmailEligible}
    AND json_array_length(v.form_settings_json,'$.responseEmails')>0
    AND NOT EXISTS(SELECT 1 FROM response_email_evaluations e WHERE e.response_id=r.id)
    ORDER BY r.completed_at,r.id LIMIT 20`).all<Candidate>()
  for (const response of results) {
    const settings = formSettings(response.settingsJson)
    const context = JSON.parse(response.contextJson) as ResponseContext
    const answers = await readResponseEmailAnswers(db, response.id)
    const { graph } = await readResponseEmailGraph(db, response.revisionId)
    const values = { ...responseEmailValues(answers, graph), ...hiddenAnswers(context), ...variableAnswers(context.calculations), 'payment:state': response.paymentState }
    const matches = (settings.responseEmails ?? []).filter(rule => !rule.condition || evaluateCondition(rule.condition, values).matched)
      .flatMap(rule => rule.recipients.map(email => ({ ruleId: rule.id, email: email.toLowerCase(), id: crypto.randomUUID(), nonce: crypto.randomUUID() })))
    const expires = new Date(Date.parse(response.releasedAt) + sevenDays).toISOString()
    const unevaluated = `r.id=? AND r.updated_at=? AND ${responseEmailEligible}
      AND NOT EXISTS(SELECT 1 FROM response_email_evaluations e WHERE e.response_id=r.id)`
    const matched = JSON.stringify(matches)
    await db.batch([
      db.prepare(`INSERT OR IGNORE INTO response_email_subscriptions(id,flow_id,rule_id,email,nonce)
        SELECT json_extract(m.value,'$.id'),r.flow_id,json_extract(m.value,'$.ruleId'),json_extract(m.value,'$.email'),json_extract(m.value,'$.nonce')
        FROM responses r JOIN json_each(?) m WHERE ${unevaluated}
        AND ${currentResponseEmailRecipient('r.flow_id', "json_extract(m.value,'$.ruleId')", "json_extract(m.value,'$.email')")}`)
        .bind(matched, response.id, response.updatedAt),
      db.prepare(`INSERT OR IGNORE INTO response_email_deliveries(id,subscription_id,response_id,response_updated_at,expires_at,status,available_at)
        SELECT 'response-email:'||lower(hex(randomblob(16))),s.id,r.id,r.updated_at,?,
          CASE WHEN s.confirmed_at IS NULL AND ?<=? THEN 'expired' ELSE 'pending' END,?
        FROM responses r JOIN json_each(?) m JOIN response_email_subscriptions s ON s.flow_id=r.flow_id
          AND s.rule_id=json_extract(m.value,'$.ruleId') AND s.email=json_extract(m.value,'$.email')
        WHERE ${unevaluated} AND s.nonce IS NOT NULL AND s.unsubscribed_at IS NULL AND ${subscriptionCurrent}`)
        .bind(expires, expires, now, now, matched, response.id, response.updatedAt),
      db.prepare(`INSERT INTO response_email_deliveries(id,subscription_id,status,available_at)
        SELECT 'response-email:consent:'||s.id,s.id,'pending',? FROM response_email_deliveries d
          JOIN response_email_subscriptions s ON s.id=d.subscription_id JOIN responses r ON r.id=d.response_id
        WHERE ${unevaluated} AND d.status='pending' AND s.confirmed_at IS NULL AND s.unsubscribed_at IS NULL
        ON CONFLICT(subscription_id) WHERE response_id IS NULL DO UPDATE SET status='pending',available_at=excluded.available_at
        WHERE response_email_deliveries.status='cancelled'`)
        .bind(now, response.id, response.updatedAt),
      db.prepare(`INSERT OR IGNORE INTO response_email_evaluations(response_id) SELECT r.id FROM responses r WHERE ${unevaluated}`)
        .bind(response.id, response.updatedAt),
    ])
  }
}
