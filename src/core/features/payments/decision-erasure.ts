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
