import { ConflictError, NotFoundError } from '../../shared/errors'
import { defaultSurvey, defaultSurveyWorkspace, maximumSurveyAge, type SurveySettings, type SurveyWorkspaceSettings } from './survey-model'

type SurveyRow = { enabled: number; page_path: string; event_name: string; attributes_json: string; sample_percent: number; cooldown_days: number; version: number }
type Candidate = SurveyRow & { flow_id: string; slug: string; revision_id: string }
const days = 86_400_000

function settings(row: SurveyRow): SurveySettings {
  return { enabled: !!row.enabled, path: row.page_path, event: row.event_name, attributes: JSON.parse(row.attributes_json),
    samplePercent: row.sample_percent, cooldownDays: row.cooldown_days, version: row.version }
}

export class SurveyRepository {
  constructor(private readonly db: D1Database) {}

  async survey(workspaceId: string, flowId: string) {
    const row = await this.db.prepare(`SELECT s.* FROM flows f LEFT JOIN targeted_surveys s ON s.flow_id=f.id
      WHERE f.workspace_id=? AND f.id=?`).bind(workspaceId, flowId).first<SurveyRow>()
    if (!row) throw new NotFoundError('This flow is not available in your workspace.')
    return row.version === null ? { ...defaultSurvey } : settings(row)
  }

  async workspace(workspaceId: string): Promise<SurveyWorkspaceSettings> {
    const row = await this.db.prepare('SELECT cooldown_days, public_key, version FROM survey_workspace_settings WHERE workspace_id=?')
      .bind(workspaceId).first<{ cooldown_days: number; public_key: string | null; version: number }>()
    return row ? { cooldownDays: row.cooldown_days, publicKey: row.public_key, version: row.version } : { ...defaultSurveyWorkspace }
  }

  async saveSurvey(workspaceId: string, flowId: string, input: SurveySettings) {
    const result = await this.db.prepare(`INSERT INTO targeted_surveys
      (flow_id, enabled, page_path, event_name, attributes_json, sample_percent, cooldown_days, version)
      SELECT f.id, ?, ?, ?, ?, ?, ?, 1 FROM flows f LEFT JOIN targeted_surveys s ON s.flow_id=f.id
      WHERE f.id=? AND f.workspace_id=? AND COALESCE(s.version, 0)=?
      ON CONFLICT(flow_id) DO UPDATE SET enabled=excluded.enabled, page_path=excluded.page_path, event_name=excluded.event_name,
        attributes_json=excluded.attributes_json, sample_percent=excluded.sample_percent, cooldown_days=excluded.cooldown_days,
        version=targeted_surveys.version+1`).bind(input.enabled ? 1 : 0, input.path, input.event, JSON.stringify(input.attributes),
      input.samplePercent, input.cooldownDays, flowId, workspaceId, input.version).run()
    if (!result.meta.changes) {
      await this.survey(workspaceId, flowId)
      throw new ConflictError('The survey settings changed. Reopen sharing to load the current settings.')
    }
    return { ...input, version: input.version + 1 }
  }

  async saveWorkspace(workspaceId: string, input: SurveyWorkspaceSettings) {
    const result = await this.db.prepare(`INSERT INTO survey_workspace_settings (workspace_id, cooldown_days, public_key, version)
      SELECT w.id, ?, ?, 1 FROM workspaces w LEFT JOIN survey_workspace_settings s ON s.workspace_id=w.id
      WHERE w.id=? AND COALESCE(s.version, 0)=?
      ON CONFLICT(workspace_id) DO UPDATE SET cooldown_days=excluded.cooldown_days, public_key=excluded.public_key,
        version=survey_workspace_settings.version+1`).bind(input.cooldownDays, input.publicKey, workspaceId, input.version).run()
    if (!result.meta.changes) throw new ConflictError('The workspace survey settings changed. Reopen sharing to load the current settings.')
    return { ...input, version: input.version + 1 }
  }

  async hostAllowed(workspaceId: string, origin: string) {
    return Boolean(await this.db.prepare(`SELECT 1 FROM workspaces w, json_each(w.embed_allowed_origins_json) e
      WHERE w.id=? AND e.value=?`).bind(workspaceId, origin).first())
  }

  async candidates(workspaceId: string, path: string, event: string, now: number) {
    const { results } = await this.db.prepare(`SELECT s.*, f.slug, r.id AS revision_id FROM targeted_surveys s
      JOIN flows f ON f.id=s.flow_id
      JOIN flow_revisions r ON r.flow_id=f.id AND r.state='published' AND r.is_current=1
      WHERE f.workspace_id=? AND f.status='open' AND s.enabled=1 AND s.sample_percent>0 AND s.event_name=?
        AND (s.page_path='' OR s.page_path=?) AND r.admission_closed_at IS NULL
        AND (r.deadline_at IS NULL OR r.deadline_at>?) AND json_extract(r.form_settings_json, '$.access') IS NULL
        AND json_extract(r.form_settings_json, '$.handoff') IS NULL
      ORDER BY f.id`).bind(workspaceId, event, path, new Date(now).toISOString()).all<Candidate>()
    return results.map(row => ({ ...settings(row), flowId: row.flow_id, slug: row.slug, revisionId: row.revision_id }))
  }

  async reserve(input: { id: string; workspaceId: string; flowId: string; revisionId: string; visitorHash: string; subjectHash: string | null;
    origin: string; now: number; survey: SurveySettings; workspace: SurveyWorkspaceSettings }) {
    const { id, workspaceId, flowId, revisionId, visitorHash, subjectHash, origin, now, survey, workspace } = input
    const globalCutoff = now - workspace.cooldownDays * days
    const surveyCutoff = now - survey.cooldownDays * days
    const cutoff = Math.min(globalCutoff, surveyCutoff)
    // D1 executes the cooldown checks and the impression as one write, including concurrent triggers in separate tabs.
    const result = await this.db.prepare(`INSERT INTO survey_impressions (id, workspace_id, flow_id, visitor_hash, subject_hash, shown_at)
      SELECT ?, f.workspace_id, f.id, ?, ?, ? FROM flows f
      JOIN targeted_surveys t ON t.flow_id=f.id
      JOIN flow_revisions r ON r.id=? AND r.flow_id=f.id
      JOIN workspaces w ON w.id=f.workspace_id
      LEFT JOIN survey_workspace_settings s ON s.workspace_id=w.id
      WHERE f.workspace_id=? AND f.id=? AND f.status='open' AND r.is_current=1 AND r.state='published'
        AND r.admission_closed_at IS NULL AND t.version=? AND COALESCE(s.version, 0)=?
        AND EXISTS (SELECT 1 FROM json_each(w.embed_allowed_origins_json) WHERE value=?)
        AND NOT EXISTS (
          SELECT 1 FROM survey_impressions WHERE workspace_id=f.workspace_id AND visitor_hash=? AND shown_at>?
            AND ((?>0 AND shown_at>?) OR (?>0 AND flow_id=f.id AND shown_at>?))
        )
        AND NOT EXISTS (
          SELECT 1 FROM survey_impressions WHERE workspace_id=f.workspace_id AND subject_hash=? AND shown_at>?
            AND ((?>0 AND shown_at>?) OR (?>0 AND flow_id=f.id AND shown_at>?))
        )`).bind(id, visitorHash, subjectHash, now, revisionId, workspaceId, flowId, survey.version, workspace.version, origin,
      visitorHash, cutoff, workspace.cooldownDays, globalCutoff, survey.cooldownDays, surveyCutoff,
      subjectHash, cutoff, workspace.cooldownDays, globalCutoff, survey.cooldownDays, surveyCutoff).run()
    return result.meta.changes === 1
  }
}

export async function purgeSurveyImpressions(db: D1Database, now: number, limit: number) {
  const result = await db.prepare(`DELETE FROM survey_impressions WHERE id IN
    (SELECT id FROM survey_impressions WHERE shown_at<=? ORDER BY shown_at LIMIT ?)`).bind(now - maximumSurveyAge, limit).run()
  return result.meta.changes
}
