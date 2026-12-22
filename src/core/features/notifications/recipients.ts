import { formSettings } from '../../shared/hiddenFields'
import type { NotificationMode } from './repository'

type Reader = { name: string; mode: NotificationMode }

/** Everyone besides `operatorId` who gets mail about new answers on a form: their own setting, and the published alert rules. */
export async function otherAnswerMail(db: D1Database, workspaceId: string, flowId: string, operatorId: string) {
  const active = `NOT EXISTS(SELECT 1 FROM operator_auth_links l JOIN oa_operators a ON a.id=l.auth_id WHERE l.operator_id=o.id AND a.status='inactive')`
  const [others, published, people] = await db.batch([
    db.prepare(`SELECT o.display_name AS name,CASE WHEN d.enabled=1 THEN 'daily' ELSE 'immediately' END AS mode FROM operators o
      LEFT JOIN notification_preferences p ON p.operator_id=o.id AND p.flow_id=?1 LEFT JOIN digest_preferences d ON d.operator_id=o.id AND d.flow_id=?1
      WHERE o.workspace_id=?2 AND o.id<>?3 AND (d.enabled=1 OR p.mode='immediately') AND ${active} ORDER BY o.display_name,o.id`).bind(flowId, workspaceId, operatorId),
    db.prepare(`SELECT r.form_settings_json AS settings FROM flow_revisions r JOIN flows f ON f.id=r.flow_id
      WHERE f.id=? AND f.workspace_id=? AND r.state='published' AND r.is_current=1`).bind(flowId, workspaceId),
    db.prepare(`SELECT o.id,o.display_name AS name FROM operators o WHERE o.workspace_id=? AND ${active}`).bind(workspaceId),
  ])
  const names = new Map((people.results as Array<{ id: string; name: string }>).map(row => [row.id, row.name]))
  const [revision] = published.results as Array<{ settings: string }>
  const rules = revision ? formSettings(revision.settings).answerAlerts ?? [] : []
  return { others: others.results as Reader[],
    alerts: rules.map(rule => ({ rule: rule.name, recipients: rule.recipientIds.flatMap(id => names.get(id) ?? []) })) }
}
