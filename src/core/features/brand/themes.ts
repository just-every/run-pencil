import { ConflictError, NotFoundError, ValidationError } from '../../shared/errors'
import { themeScreens, type ThemeDesign, type ThemeEntry, type FormTheme, type ThemeAssetSlot } from '../../shared/formTheme'
import { contrastRatio } from './brand'
import type { ThemeAssets, ThemeUpload } from './theme-assets'

type ThemeRow = { id: string; name: string; version: number; appearanceJson: string }
type ThemeInput = { name: string; design: ThemeDesign; image?: ThemeUpload | null; font?: ThemeUpload | null }
const themeColumns = 'id, name, version, appearance_json AS appearanceJson'
const referenced = `SELECT 1 FROM flow_revisions r JOIN flows f ON f.id=r.flow_id
  WHERE f.workspace_id=form_themes.workspace_id AND json_extract(r.form_settings_json,'$.themeId')=form_themes.id
  UNION ALL
  SELECT 1 FROM team_templates t WHERE t.workspace_id=form_themes.workspace_id AND t.retired_at IS NULL
    AND json_extract(t.structure_json,'$.formSettings.themeId')=form_themes.id`

export function themePublicationIssues(theme: FormTheme, steps: readonly { id: string; kind: string }[]) {
  const pairs = [
    ['Question text and background', theme.question, theme.background],
    ['Answer text and background', theme.answer, theme.background],
    ['Button text and button', theme.buttonText, theme.button],
  ] as const
  const failures = pairs.filter(([, first, second]) => contrastRatio(first, second) < 4.5)
  if (!failures.length) return []
  return themeScreens.flatMap(screen => {
    const step = steps.find(step => step.kind === screen)
    return step ? failures.map(([label, first, second]) => ({
      stepId: step.id,
      reason: `${screen[0].toUpperCase() + screen.slice(1)} screen: ${label} has ${contrastRatio(first, second).toFixed(2)}:1 contrast. Use at least 4.5:1.`,
    })) : []
  })
}

export class FormThemes {
  constructor(private readonly db: D1Database, private readonly assets: ThemeAssets) {}

  private async row(workspaceId: string, id: string) {
    const row = await this.db.prepare(`SELECT ${themeColumns} FROM form_themes WHERE workspace_id=? AND id=?`).bind(workspaceId, id).first<ThemeRow>()
    if (!row) throw new NotFoundError('This form theme is not available in your workspace.')
    return row
  }

  async list(workspaceId: string): Promise<ThemeEntry[]> {
    const [themes, uses] = await this.db.batch([
      this.db.prepare(`SELECT ${themeColumns} FROM form_themes WHERE workspace_id=? ORDER BY name, id`).bind(workspaceId),
      this.db.prepare(`SELECT DISTINCT json_extract(r.form_settings_json,'$.themeId') AS themeId, f.id, f.title
        FROM flows f JOIN flow_revisions r ON r.flow_id=f.id
        WHERE f.workspace_id=? AND (r.state='draft' OR r.is_current=1) AND json_type(r.form_settings_json,'$.themeId')='text'
        ORDER BY f.title,f.id`).bind(workspaceId),
    ])
    return (themes.results as ThemeRow[]).map(({ appearanceJson, ...row }) => ({
      ...row,
      appearance: JSON.parse(appearanceJson),
      forms: (uses.results as { themeId: string; id: string; title: string }[])
        .filter(use => use.themeId === row.id).map(({ id, title }) => ({ id, title })),
    }))
  }

  async get(workspaceId: string, id: string): Promise<FormTheme> {
    const row = await this.row(workspaceId, id)
    return JSON.parse(row.appearanceJson)
  }

  async save(workspaceId: string, input: ThemeInput, editing?: { id: string; version: number }) {
    const id = editing?.id ?? crypto.randomUUID()
    const row = editing ? await this.row(workspaceId, id) : undefined
    if (row && row.version !== editing?.version) throw new ConflictError('This theme changed. Reload the theme library and try again.')
    const previous = row ? JSON.parse(row.appearanceJson) as FormTheme : undefined
    const appearance: FormTheme = { ...input.design }
    for (const slot of ['image', 'font'] as const) {
      const upload = input[slot]
      const asset = upload ? await this.assets.store(workspaceId, id, slot, upload) : upload === null ? undefined : previous?.[slot]
      if (asset) appearance[slot] = asset
    }
    if ([appearance.questionFont, appearance.answerFont].includes('custom') && !appearance.font) {
      throw new ValidationError('Upload a WOFF2 font or choose a bundled font.')
    }
    if (!editing) return this.insert(workspaceId, id, input.name, appearance)
    const saved = await this.db.prepare(`UPDATE OR IGNORE form_themes SET name=?, appearance_json=?, version=version+1
      WHERE workspace_id=? AND id=? AND version=? RETURNING id`).bind(input.name, JSON.stringify(appearance), workspaceId, id, editing.version).first()
    if (!saved) {
      if ((await this.row(workspaceId, id)).version !== editing.version) throw new ConflictError('This theme changed. Reload the theme library and try again.')
      throw new ValidationError('A theme with that name already exists.')
    }
    return { id }
  }

  async duplicate(workspaceId: string, sourceId: string, name: string) {
    return this.insert(workspaceId, crypto.randomUUID(), name, await this.get(workspaceId, sourceId))
  }

  private async insert(workspaceId: string, id: string, name: string, appearance: FormTheme) {
    const result = await this.db.prepare(`INSERT OR IGNORE INTO form_themes (id,workspace_id,name,appearance_json)
      VALUES (?,?,?,?) RETURNING id`).bind(id, workspaceId, name, JSON.stringify(appearance)).first()
    if (!result) throw new ValidationError('A theme with that name already exists.')
    return { id }
  }

  async remove(workspaceId: string, id: string) {
    await this.row(workspaceId, id)
    const deleted = await this.db.prepare(`DELETE FROM form_themes WHERE workspace_id=? AND id=? AND NOT EXISTS(${referenced}) RETURNING id`).bind(workspaceId, id).first()
    if (!deleted) throw new ValidationError('This theme is used by a form or team template.')
  }

  async draftAsset(workspaceId: string, id: string, slot: ThemeAssetSlot) {
    return this.assets.read((await this.get(workspaceId, id))[slot])
  }

  async publishedAsset(revisionId: string, slot: ThemeAssetSlot) {
    const revision = await this.db.prepare(`SELECT json_extract(r.form_settings_json,'$.themeSnapshot') AS snapshot
      FROM flow_revisions r JOIN flows f ON f.id=r.flow_id WHERE r.id=? AND r.state='published' AND f.status IN ('open','closed')`).bind(revisionId).first<{ snapshot: string | null }>()
    return this.assets.read(revision?.snapshot ? (JSON.parse(revision.snapshot) as FormTheme)[slot] : undefined)
  }
}
