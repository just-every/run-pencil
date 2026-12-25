import { admittedResponseSql, heldResponseSql, reviewSql, sqlInstant, unconfirmedSql } from './responses'

/** Recorded with a publication whose limit is the number of places of the whole form (FLOW-016). */
export const sharedPlaces = { 'flow.places.v1': 'all-publications' } as const

/** RESP-009: the places taken on every publication of a form. Answers imported from another product take none. */
export const takenPlacesSql = (flow: string, only = '') => `(SELECT count(*) FROM flow_revisions pub JOIN responses taken ON taken.revision_id = pub.id
  WHERE pub.flow_id = ${flow} AND taken.source != 'imported' AND ${admittedResponseSql('taken')}${only && ` AND ${only}`})`

/** Whether the limit of this publication counts a taken place. One from before places were shared counted from its own
 * start: answers released and, on a payment form, paid since then. A refund, or one that failed, does not take a place again. */
const countedBy = (revision: string) => `CASE WHEN json_extract(${revision}.policy_snapshot_json, '$."flow.places.v1"') = 'all-publications' THEN 1
  WHEN taken.completed_at >= ${revision}.published_at OR taken.released_at >= ${revision}.published_at THEN 1
  WHEN EXISTS (SELECT 1 FROM payment_movements back WHERE back.response_id = taken.id AND back.amount < 0)
    THEN (SELECT min(paid.occurred_at) FROM payment_movements paid WHERE paid.response_id = taken.id AND paid.amount > 0) >= ${revision}.published_at
  ELSE EXISTS (SELECT 1 FROM response_payments p WHERE p.response_id = taken.id AND p.state_changed_at >= ${revision}.published_at) END`

/** All places of the form as this publication set them, or null without a limit: its number and the places it does not count. */
export const placesSql = (revision: string) => `${revision}.target_completed_responses + ${takenPlacesSql(`${revision}.flow_id`, `${countedBy(revision)} IS NOT 1`)}`

// Reminder claims come close to D1's expression depth, so the count stands in as few conditions as possible.
const current = (flow: string, test: string) => `EXISTS (SELECT 1 FROM flow_revisions live WHERE live.flow_id = ${flow}
  AND live.is_current = 1 AND live.state = 'published' AND (${test}))`
const full = `live.target_completed_responses <= ${takenPlacesSql('live.flow_id', countedBy('live'))}`

/** The current publication sets the limit for all of them. */
export const formFullSql = (flow: string) => current(flow, full)
/** No publication of the form may give a place away now: it is full, or closed because it was. */
export const placesGoneSql = (flow: string) => current(flow, `live.admission_close_reason IS 'target' OR (${full})`)

/** The places held on every publication of a form, for people who are paying now. None of them is a taken place. */
export const heldPlacesSql = (flow: string) => `(SELECT count(*) FROM flow_revisions pub JOIN responses held ON held.revision_id = pub.id
  WHERE pub.flow_id = ${flow} AND held.source != 'imported' AND ${heldResponseSql('held')})`
/** The held places of a form that wait for Stripe's word or the owner's decision. */
export const unconfirmedPlacesSql = (flow: string) => `(SELECT count(*) FROM flow_revisions pub JOIN responses held ON held.revision_id = pub.id
  WHERE pub.flow_id = ${flow} AND held.source != 'imported' AND ${heldResponseSql('held')} AND ${unconfirmedSql('held.id')})`
const allHeld = `live.target_completed_responses IS NOT NULL AND live.target_completed_responses <= ${takenPlacesSql('live.flow_id', countedBy('live'))} + ${heldPlacesSql('live.flow_id')}`
/** The form has places, and every one that is not taken is held. */
export const placesHeldSql = (flow: string) => current(flow, allHeld)
/** Nobody can start a checkout or send free answers now: the places are gone, or held until a checkout ends. */
export const noFreePlaceSql = (flow: string) => current(flow, `live.admission_close_reason IS 'target' OR (${allHeld})`)
/** Whether places are limited where this response came in: on its form, or on its link. */
export const limitedSql = (response: string) => `(${current(`${response}.flow_id`, 'live.target_completed_responses IS NOT NULL')}
  OR EXISTS (SELECT 1 FROM response_collector owner JOIN collectors link ON link.id = owner.collector_id WHERE owner.response_id = ${response}.id AND link.response_limit IS NOT NULL))`
/** One more open checkout would hold more than half of the places that are not taken. */
export const heavilyHeldSql = (flow: string) => current(flow, `live.target_completed_responses IS NOT NULL
  AND 2 * (${heldPlacesSql('live.flow_id')} + 1) > live.target_completed_responses - ${takenPlacesSql('live.flow_id', countedBy('live'))}`)
/** More places are taken than the form has. */
export const overfullSql = (flow: string) => current(flow, `live.target_completed_responses < ${takenPlacesSql('live.flow_id', countedBy('live'))}`)

/** RESP-009: the paid orders beyond the places of their form. First the ones whose place was offered again, then the
 * ones paid last. `form` chooses the current publications v to look at. */
export const placelessSql = (form: string) => `SELECT id FROM (SELECT kept.id, over.extra, row_number() OVER (PARTITION BY kept.flow_id ORDER BY page.offered_at IS NOT NULL DESC,
    coalesce((SELECT min(m.occurred_at) FROM payment_movements m WHERE m.response_id=kept.id AND m.amount>0), p.state_changed_at) DESC, p.state_changed_at DESC, kept.id DESC) AS last
  FROM responses kept JOIN response_payments p ON p.response_id=kept.id LEFT JOIN checkout_attempts page ON page.response_id=p.response_id AND page.attempt=p.attempt
  JOIN (SELECT v.flow_id, ${takenPlacesSql('v.flow_id')} - (${placesSql('v')}) AS extra FROM flow_revisions v
    WHERE ${form} AND v.is_current=1 AND v.state='published' AND v.target_completed_responses IS NOT NULL) over ON over.flow_id=kept.flow_id AND over.extra>0
  WHERE p.state IN ('paid','partially_refunded') AND ${admittedResponseSql('kept')}) WHERE last<=extra`

/** A full form closes on every publication. `when` ties it to the change that took the place. */
export function closeFullRevisions(db: D1Database, flow: { sql: string; params: string[] }, now: string, when: string, ...params: string[]) {
  return db.prepare(`UPDATE flow_revisions SET admission_closed_at = ?, admission_close_reason = 'target', updated_at = ?
    WHERE flow_id = ${flow.sql} AND state = 'published' AND admission_closed_at IS NULL AND ${placesGoneSql('flow_revisions.flow_id')} AND ${when}`)
    .bind(now, now, ...flow.params, ...params)
}

export function closeFullForm(db: D1Database, flow: { sql: string; params: string[] }, now: string, when = '1', ...params: string[]) {
  return [
    closeFullRevisions(db, flow, now, when, ...params),
    db.prepare(`UPDATE flows SET status = 'closed', last_activity_at = ?, updated_at = ? WHERE id = ${flow.sql} AND status = 'open' AND EXISTS (
      SELECT 1 FROM flow_revisions WHERE flow_id = flows.id AND state = 'published' AND is_current = 1
        AND admission_closed_at IS NOT NULL AND admission_close_reason = 'target') AND ${when}`)
      .bind(now, now, ...flow.params, ...params),
  ]
}

/** The rules of the alerts that every owner gets about an order: it was paid and the form has no place for it, Stripe does
 * not say how its checkout ended, Stripe says that it was paid and its signed message never came, or it is paid and Pencil
 * holds it back for review. */
export const orderAlerts = { places: 'Paid without a place', unconfirmed: 'Payment not confirmed', unrecorded: 'Paid, but not recorded', review: 'Paid, but held for review' } as const
export type OrderAlert = keyof typeof orderAlerts
/** An alert that comes back every day carries its day behind a colon, so each one is a delivery of its own. */
export const alertRuleSql = (id: string) => `substr(${id},1,instr(${id}||':',':')-1)`
export const orderAlertOf = (ruleId: string) => { const rule = ruleId.split(':')[0]; return Object.hasOwn(orderAlerts, rule) ? rule as OrderAlert : undefined }
export const ownsSql = (operator: string) => `EXISTS (SELECT 1 FROM operator_auth_links l JOIN oa_operators a ON a.id=l.auth_id WHERE l.operator_id=${operator} AND a.role='owner' AND a.status='active')`
/** Runs in the batch that took the money or released the order, so the alert exists as soon as the fact does. Nothing is refunded here. */
export function alertPaidWithoutPlace(db: D1Database, responseId: string, now: string, when: string, ...params: string[]) {
  return db.prepare(`INSERT OR IGNORE INTO answer_alert_deliveries(id,response_id,rule_id,rule_name,operator_id,status,idempotency_key,available_at,created_at,updated_at)
    SELECT lower(hex(randomblob(16))),r.id,'places','${orderAlerts.places}',o.id,'pending','places:'||lower(hex(randomblob(16))),?,?,?
    FROM responses r JOIN operators o ON o.workspace_id=r.workspace_id
    WHERE r.id=? AND r.state='released' AND r.is_test=0 AND EXISTS (SELECT 1 FROM response_payments p WHERE p.response_id=r.id AND p.state='paid')
      AND ${ownsSql('o.id')}
      AND ${overfullSql('r.flow_id')} AND ${when}`).bind(now, now, now, responseId, ...params)
}

/** One email a day for each form and question while an order waits, about the one that has waited longest. An order that
 * already waited when 0095 was applied is named a day later at the earliest, so that updating sends nothing. Once a paid
 * order was released, refunded or deleted, the next one under review is named at once: its buyer has heard nothing yet.
 * A place that the owner offered again is named only if Stripe called it paid after that. */
export function alertWaitingOrders(db: D1Database, now: string) {
  return db.prepare(`INSERT OR IGNORE INTO answer_alert_deliveries(id,response_id,rule_id,rule_name,operator_id,status,idempotency_key,available_at,created_at,updated_at)
    SELECT lower(hex(randomblob(16))),late.id,late.rule||':'||substr(?,1,10),CASE late.rule WHEN 'review' THEN '${orderAlerts.review}' WHEN 'unrecorded' THEN '${orderAlerts.unrecorded}' ELSE '${orderAlerts.unconfirmed}' END,o.id,'pending','places:'||lower(hex(randomblob(16))),?,?,?
    FROM (SELECT *,row_number() OVER (PARTITION BY flow_id,rule ORDER BY started_at,id) AS turn FROM (SELECT r.id,r.flow_id,r.workspace_id,asked.rule,asked.started_at FROM (SELECT page.response_id,page.started_at,page.offered_at,page.asked_at,page.alert_after,CASE WHEN page.answer='paid' THEN 'unrecorded' ELSE 'unconfirmed' END AS rule
        FROM response_payments p JOIN checkout_attempts page ON page.response_id=p.response_id AND page.attempt=p.attempt
        WHERE p.state IN ('pending','failed','processing') AND page.ended_at IS NULL) asked JOIN responses r ON r.id=asked.response_id
      WHERE r.is_test=0 AND r.notification_eligible=1 AND (asked.offered_at IS NULL OR asked.rule='unrecorded' AND asked.asked_at>asked.offered_at) AND (asked.alert_after IS NULL OR asked.alert_after<=${sqlInstant("'+0 days'")}) AND ${unconfirmedSql('r.id')} AND ${limitedSql('r')}
      UNION ALL SELECT r.id,r.flow_id,r.workspace_id,'review',r.completed_at FROM responses r WHERE r.is_test=0 AND r.notification_eligible=1 AND ${reviewSql('r')})) late
    JOIN operators o ON o.workspace_id=late.workspace_id AND ${ownsSql('o.id')}
    WHERE late.turn=1 AND NOT EXISTS (SELECT 1 FROM answer_alert_deliveries told JOIN responses other ON other.id=told.response_id
      WHERE other.flow_id=late.flow_id AND ${alertRuleSql('told.rule_id')}=late.rule AND told.operator_id=o.id AND told.created_at>${sqlInstant("'-1 day'")} AND (late.rule!='review' OR ${reviewSql('other')}))`).bind(now, now, now, now)
}

/** The flow that a response belongs to. */
export const flowOfResponse = (responseId: string) => ({ sql: '(SELECT flow_id FROM responses WHERE id = ?)', params: [responseId] })
export const flowById = (flowId: string) => ({ sql: '?', params: [flowId] })
