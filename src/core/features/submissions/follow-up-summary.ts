export type DueWindow = { from: string; to: string }

// One workflow per admitted response. The window follows its original deadline,
// even if the rule, assignee or respondent's permission has since changed.
// As in Results, only the person's recorded contact time counts for contact.
const counts = `COUNT(*) AS total,
  COUNT(*) FILTER (WHERE assignee_id IS NULL) AS unassigned,
  COUNT(*) FILTER (WHERE closed_at IS NULL) AS unresolved,
  COUNT(*) FILTER (WHERE closed_at<=due_at) AS closedOnTime,
  COUNT(*) FILTER (WHERE closed_at>due_at) AS closedLate,
  COUNT(*) FILTER (WHERE closed_at IS NOT NULL AND contacted_at IS NULL) AS closedWithoutConfirmedContact,
  COUNT(*) FILTER (WHERE closed_at IS NOT NULL AND contacted_at IS NULL AND reply_state='accepted') AS closedAcceptedOnly,
  COUNT(*) FILTER (WHERE closed_at IS NOT NULL AND contacted_at IS NULL AND reply_state='unknown') AS closedUnknown,
  COUNT(*) FILTER (WHERE contacted_at<=due_at) AS confirmedOnTime,
  COUNT(*) FILTER (WHERE contacted_at>due_at) AS confirmedLate,
  COUNT(*) FILTER (WHERE reply_state='accepted' AND contacted_at IS NULL) AS acceptedWithoutConfirmation,
  COUNT(*) FILTER (WHERE reply_state IS NULL) AS none,
  COUNT(*) FILTER (WHERE reply_state='queued') AS queued,
  COUNT(*) FILTER (WHERE reply_state='handoff') AS handoff,
  COUNT(*) FILTER (WHERE reply_state='cancelled') AS cancelled,
  COUNT(*) FILTER (WHERE reply_state='accepted') AS accepted,
  COUNT(*) FILTER (WHERE reply_state='rejected') AS rejected,
  COUNT(*) FILTER (WHERE reply_state='unknown') AS unknown`

export function followUpCounts(db: D1Database, where: string, bindings: unknown[], asOf: string) {
  return db.prepare(`WITH cohort AS (
    SELECT w.assignee_id,w.due_at,w.closed_at,w.contacted_at,w.reply_state
    FROM responses r JOIN submission_workflows w ON w.response_id=r.id WHERE ${where}
  )
  SELECT 0 AS dueOnly, ${counts} FROM cohort
  UNION ALL
  SELECT 1 AS dueOnly, ${counts} FROM cohort WHERE due_at<=?
  ORDER BY dueOnly`).bind(...bindings, asOf)
}

export function followUpTotals(row: Record<string, number>) {
  const { dueOnly, closedAcceptedOnly, closedUnknown, none, queued, handoff, cancelled, accepted, rejected, unknown, ...totals } = row
  // The transport column is independent of human attestation. Partition closed
  // work once, giving confirmation precedence over any recorded mail state.
  const closedEvidence = {
    confirmed: row.closedOnTime + row.closedLate - row.closedWithoutConfirmedContact,
    acceptedOnly: closedAcceptedOnly,
    unknown: closedUnknown,
    none: row.closedWithoutConfirmedContact - closedAcceptedOnly - closedUnknown,
  }
  return { ...totals, closedEvidence, transport: { none, queued, handoff, cancelled, accepted, rejected, unknown },
    closedOnTimeRate: row.total ? row.closedOnTime / row.total : null,
    confirmedOnTimeRate: row.total ? row.confirmedOnTime / row.total : null }
}
