export const activeWorkOperator = `trim(o.email)<>'' AND NOT EXISTS (
  SELECT 1 FROM operator_auth_links l JOIN oa_operators auth ON auth.id=l.auth_id
  WHERE l.operator_id=o.id AND auth.status='inactive'
)`

export function workCanFinish(actor: string, now: string) {
  return `(work.assignee_id=${actor} OR (work.escalation_id=${actor} AND work.deadline_at<=${now}))`
}
