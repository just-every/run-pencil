import { NotFoundError, ValidationError } from '../../shared/errors'
import type { ScorecardOptions } from './scorecardModel'

export async function programScorecardSource(db: D1Database, workspaceId: string, dashboardId: string, flowId: string) {
  const source = await db.prepare(`SELECT f.title, w.time_zone AS zone FROM saved_report_dashboards d
    JOIN json_each(d.view_ids_json) item
    JOIN saved_report_views view ON view.id=item.value AND view.workspace_id=d.workspace_id
    JOIN flows f ON f.id=view.flow_id AND f.workspace_id=d.workspace_id
    JOIN workspaces w ON w.id=f.workspace_id
    WHERE d.id=? AND d.workspace_id=? AND d.scope='program' AND f.id=? LIMIT 1`)
    .bind(dashboardId, workspaceId, flowId).first<{ title: string; zone: string }>()
  if (!source) throw new NotFoundError('This form is unavailable on the program dashboard.')
  return source
}

export async function scorecardOptions(db: D1Database, flowId: string, zone: string): Promise<ScorecardOptions> {
  const [questions, fields] = await db.batch([
    db.prepare(`WITH published AS (
      SELECT s.stable_id AS id, s.prompt, s.question_type AS type, v.id AS revisionId, v.number AS revisionNumber,
        ROW_NUMBER() OVER (PARTITION BY s.stable_id ORDER BY v.number DESC) AS latest,
        MIN(s.question_type) OVER (PARTITION BY s.stable_id) AS minType,
        MAX(s.question_type) OVER (PARTITION BY s.stable_id) AS maxType
      FROM flow_revisions v JOIN flow_steps s ON s.revision_id=v.id
      WHERE v.flow_id=? AND v.state='published' AND s.kind='question'
    )
    SELECT id, prompt, type, CASE WHEN minType<>maxType THEN revisionId END AS revisionId,
      CASE WHEN minType<>maxType THEN revisionNumber END AS revisionNumber
    FROM published WHERE (latest=1 OR minType<>maxType) AND type IN ('nps','csat','ces')
    ORDER BY prompt,id,revisionNumber DESC`).bind(flowId),
    db.prepare(`WITH declared AS (
      SELECT json_extract(field.value,'$.id') AS id, json_extract(field.value,'$.name') AS name,
        ROW_NUMBER() OVER (PARTITION BY json_extract(field.value,'$.id') ORDER BY v.number DESC) AS latest
      FROM flow_revisions v JOIN json_each(v.form_settings_json,'$.hiddenFields') field
      WHERE v.flow_id=? AND v.state='published'
    )
    SELECT id,name FROM declared WHERE latest=1 ORDER BY name,id`).bind(flowId),
  ])
  return { zone, questions: questions.results as ScorecardOptions['questions'], hiddenFields: fields.results as ScorecardOptions['hiddenFields'] }
}

export async function validateScorecardBreakdown(db: D1Database, flowId: string, breakdown: string) {
  if (breakdown === 'channel') return
  const field = await db.prepare(`SELECT 1 FROM flow_revisions v JOIN json_each(v.form_settings_json,'$.hiddenFields') field
    WHERE v.flow_id=? AND v.state='published' AND json_extract(field.value,'$.id')=? LIMIT 1`)
    .bind(flowId, breakdown.slice('hidden:'.length)).first()
  if (!field) throw new ValidationError('Choose a hidden field declared on this form.')
}
