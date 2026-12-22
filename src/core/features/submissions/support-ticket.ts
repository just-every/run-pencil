import type { SupportTicket } from './follow-up-model'

// One route per workflow. A recorded ticket is a handoff out of Pencil, so it
// shares the state that Pencil's own email uses and survives closing.
const prefix = 'support:'
export const supportTicketSql = `CASE WHEN w.reply_state='handoff' AND w.reply_reason LIKE '${prefix}%' THEN substr(w.reply_reason,${prefix.length + 1}) END`
export const supportTicket = (stored: string | null): SupportTicket | null => stored === null ? null : JSON.parse(stored)
export const supportOutcome = (id: string) => `Handled in support ticket ${id}. Contact not confirmed in Pencil.`
export const storedTicket = ({ id, url }: SupportTicket) => prefix + JSON.stringify({ id, url })
