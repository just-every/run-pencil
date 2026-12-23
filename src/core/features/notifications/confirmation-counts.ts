export type ConfirmationCounts = { accepted: number; waiting: number; failed: number; unknown: number; cancelled: number }

/** What became of one form's confirmation emails to respondents. Counts only: never an address or a response. */
export async function confirmationCounts(db: D1Database, workspaceId: string, flowId: string): Promise<ConfirmationCounts> {
  const { results } = await db.prepare(`SELECT CASE d.status WHEN 'sent' THEN 'accepted' WHEN 'pending' THEN 'waiting' WHEN 'sending' THEN 'waiting' ELSE d.status END AS state, count(*) AS total
    FROM responses r JOIN confirmation_deliveries d ON d.response_id=r.id WHERE r.workspace_id=? AND r.flow_id=? GROUP BY state`)
    .bind(workspaceId, flowId).all<{ state: keyof ConfirmationCounts; total: number }>()
  return { accepted: 0, waiting: 0, failed: 0, unknown: 0, cancelled: 0, ...Object.fromEntries(results.map(row => [row.state, row.total])) }
}
