import { auditConfirmation, confirmationLive, confirmationRecipient } from './confirmation-queue'

export const approvalNoticeLive = `${confirmationLive} AND EXISTS(
  SELECT 1 FROM submission_approval_steps s WHERE s.id=d.step_id AND s.response_id=r.id
  AND s.response_version=COALESCE((SELECT max(rv.number) FROM response_versions rv WHERE rv.response_id=r.id),1)
)`

/** Use only the mailbox that the published confirmation routed to and actually reached. */
export async function prepareApprovalNotices(db: D1Database, now: string) {
  const unusable = `NOT (${approvalNoticeLive}) OR c.status IN ('failed','cancelled','unknown') OR c.armed=0`
  const rows = await db.prepare(`WITH candidates AS (
    SELECT d.id,c.recipient,CASE WHEN ${unusable} THEN 1 ELSE 0 END AS cancelled
    FROM approval_notice_deliveries d JOIN responses r ON r.id=d.response_id
    JOIN flow_revisions v ON v.id=r.revision_id LEFT JOIN confirmation_deliveries c ON c.response_id=r.id
    WHERE d.status='pending' AND d.armed=1 AND d.recipient IS NULL
      AND ((${unusable}) OR (c.status='sent' AND c.recipient IS NOT NULL))
    ORDER BY d.available_at,d.id LIMIT 50
  )
  UPDATE approval_notice_deliveries AS d SET
    recipient=CASE WHEN candidates.cancelled=0 THEN candidates.recipient END,
    status=CASE WHEN candidates.cancelled=1 THEN 'cancelled' ELSE 'pending' END,
    reason=CASE WHEN candidates.cancelled=1 THEN 'No eligible delivered confirmation or this response version is no longer current.' END,
    updated_at=?
  FROM candidates WHERE d.id=candidates.id RETURNING status,
    (SELECT workspace_id FROM responses WHERE id=response_id) AS workspaceId`)
    .bind(now).all<{ status: string; workspaceId: string }>()
  for (const row of rows.results) {
    if (row.status === 'cancelled') await auditConfirmation(db, row.workspaceId, row.status, 'No eligible delivered confirmation or this response version is no longer current.', now, 'respondent.approval_notice')
  }
}

export const approvalNoticeRecipient = `${confirmationRecipient}
  AND EXISTS(SELECT 1 FROM confirmation_deliveries c WHERE c.response_id=r.id AND c.status='sent'
    AND c.armed=1 AND c.recipient=d.recipient)`
