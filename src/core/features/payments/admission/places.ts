import { admittedResponseSql, heldResponseSql } from './responses'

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

/** The rule of the alert that every owner gets when an order is paid and the form has no place for it. */
export const withoutPlace = { id: 'places', name: 'Paid without a place' } as const
/** Runs in the batch that took the money or released the order, so the alert exists as soon as the fact does. Nothing is refunded here. */
export function alertPaidWithoutPlace(db: D1Database, responseId: string, now: string, when: string, ...params: string[]) {
  return db.prepare(`INSERT OR IGNORE INTO answer_alert_deliveries(id,response_id,rule_id,rule_name,operator_id,status,idempotency_key,available_at,created_at,updated_at)
    SELECT lower(hex(randomblob(16))),r.id,'${withoutPlace.id}','${withoutPlace.name}',o.id,'pending','places:'||lower(hex(randomblob(16))),?,?,?
    FROM responses r JOIN operators o ON o.workspace_id=r.workspace_id
    WHERE r.id=? AND r.state='released' AND r.is_test=0 AND EXISTS (SELECT 1 FROM response_payments p WHERE p.response_id=r.id AND p.state='paid')
      AND EXISTS (SELECT 1 FROM operator_auth_links l JOIN oa_operators a ON a.id=l.auth_id WHERE l.operator_id=o.id AND a.role='owner' AND a.status='active')
      AND ${overfullSql('r.flow_id')} AND ${when}`).bind(now, now, now, responseId, ...params)
}

/** The flow that a response belongs to. */
export const flowOfResponse = (responseId: string) => ({ sql: '(SELECT flow_id FROM responses WHERE id = ?)', params: [responseId] })
export const flowById = (flowId: string) => ({ sql: '?', params: [flowId] })
