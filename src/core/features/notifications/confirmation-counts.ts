export type ConfirmationCounts = { accepted: number; waiting: number; failed: number; unknown: number; cancelled: number }

/** What became of one person's confirmation, and why when it did not go out. The reason is Pencil's own sentence, never an answer. */
export type Confirmation = { state: keyof ConfirmationCounts; reason: string | null }
const state = `CASE d.status WHEN 'sent' THEN 'accepted' WHEN 'pending' THEN 'waiting' WHEN 'sending' THEN 'waiting' ELSE d.status END`
/** JSON of a Confirmation for response r, or null when none was due. */
export const confirmationSql = `(SELECT json_object('state',${state},'reason',d.reason) FROM confirmation_deliveries d WHERE d.response_id=r.id)`

/** What became of one form's confirmation emails to respondents. Counts only: never an address or a response. */
export async function confirmationCounts(db: D1Database, workspaceId: string, flowId: string): Promise<ConfirmationCounts> {
  const { results } = await db.prepare(`SELECT ${state} AS outcome, count(*) AS total
    FROM responses r JOIN confirmation_deliveries d ON d.response_id=r.id WHERE r.workspace_id=? AND r.flow_id=? GROUP BY outcome`)
    .bind(workspaceId, flowId).all<{ outcome: keyof ConfirmationCounts; total: number }>()
  return { accepted: 0, waiting: 0, failed: 0, unknown: 0, cancelled: 0, ...Object.fromEntries(results.map(row => [row.outcome, row.total])) }
}
