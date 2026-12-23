import { foldSearch } from '../../shared/searchFold'

// A person decides an agent's request from its saved summary. That copy can hold
// a buyer's address or a reason in free text, so it goes with the buyer. The
// decision, order ID, amount, approver and digest stay.
const held = ['agent_door_approvals', 'agent_door_reviews'] as const

/** With one order: the address and reason shown for its refund. */
export const eraseRefundDecisions = (responseId: string, auditId: string): { sql: string; params: string[] }[] => held.map(table => ({
  sql: `UPDATE ${table} SET saved=json_remove(saved,'$.args.reason','$.summary.target.email','$.summary.items')
    WHERE json_extract(saved,'$.tool')='pencil.flows.refund_order' AND json_extract(saved,'$.summary.target.id')=?
      AND EXISTS (SELECT 1 FROM audit_entries WHERE id=?)`, params: [responseId, auditId] }))

/** With one person: the address an agent searched for, or asked to stop email to. */
export const eraseBuyerSearches = (email: string): { sql: string; params: string[] }[] => held.flatMap(table => [{
  sql: `UPDATE ${table} SET saved=json_remove(saved,'$.args.email','$.summary.arguments.email')
    WHERE json_extract(saved,'$.tool')='pencil.flows.buyer_orders'
      AND lower(trim(json_extract(saved,'$.summary.arguments.email')))=?`, params: [email] }, {
  sql: `UPDATE ${table} SET saved=json_remove(saved,'$.args.email','$.summary.items')
    WHERE json_extract(saved,'$.tool')='pencil.flows.stop_email'
      AND lower(trim(json_extract(saved,'$.args.email')))=?`, params: [email] }])

const searched = `json_extract(saved,'$.tool')='pencil.flows.response_context' AND json_extract(saved,'$.summary.arguments.search')`

/** With one person's answers, and before them: words an agent searched for that these answers contain, such as a name.
 * Capitals, accents and quotes are compared as the results search does. A mark takes the place of the words, so a
 * request still waiting for a decision finds nobody instead of everybody. */
export async function eraseAnswerSearches(db: D1Database, responseIds: string[], emails: string[]): Promise<D1PreparedStatement[]> {
  const { results } = await db.prepare(held.map(table => `SELECT json_extract(saved,'$.summary.arguments.search') AS words FROM ${table}
    WHERE ${searched} IS NOT NULL`).join(' UNION ')).all<{ words: string }>()
  const searches = results.map(({ words }) => ({ words, folded: foldSearch(words.trim()) })).filter(({ folded }) => folded)
  if (!searches.length) return []
  return held.map(table => db.prepare(`UPDATE ${table} SET saved=json_replace(saved,'$.args.search','[erased]','$.summary.arguments.search','[erased]')
    WHERE ${searched} IN (SELECT json_extract(s.value,'$.words') FROM json_each(?) s
      WHERE json_extract(s.value,'$.folded') IN (SELECT value FROM json_each(?)) OR EXISTS (SELECT 1 FROM response_search_values v
        WHERE v.response_id IN (SELECT value FROM json_each(?)) AND instr(v.value,json_extract(s.value,'$.folded'))>0))`)
    .bind(JSON.stringify(searches), JSON.stringify(emails.map(foldSearch)), JSON.stringify(responseIds)))
}
