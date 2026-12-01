CREATE TABLE form_themes (
  id TEXT PRIMARY KEY NOT NULL,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name TEXT NOT NULL COLLATE NOCASE,
  appearance_json TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 0,
  UNIQUE (workspace_id, name)
);

-- A save and a library deletion may arrive together. The database enforces the
-- same workspace rule whenever a draft or template records a new selection.
CREATE TRIGGER flow_revision_theme_insert
BEFORE INSERT ON flow_revisions
WHEN json_type(NEW.form_settings_json, '$.themeId') = 'text'
  AND NOT EXISTS (
    SELECT 1 FROM form_themes t JOIN flows f ON f.workspace_id = t.workspace_id
    WHERE f.id = NEW.flow_id AND t.id = json_extract(NEW.form_settings_json, '$.themeId')
  )
BEGIN
  SELECT RAISE(ABORT, 'PENCIL_THEME_WORKSPACE');
END;

CREATE TRIGGER flow_revision_theme_update
BEFORE UPDATE OF form_settings_json ON flow_revisions
WHEN json_type(NEW.form_settings_json, '$.themeId') = 'text'
  AND json_extract(NEW.form_settings_json, '$.themeId') IS NOT json_extract(OLD.form_settings_json, '$.themeId')
  AND NOT EXISTS (
    SELECT 1 FROM form_themes t JOIN flows f ON f.workspace_id = t.workspace_id
    WHERE f.id = NEW.flow_id AND t.id = json_extract(NEW.form_settings_json, '$.themeId')
  )
BEGIN
  SELECT RAISE(ABORT, 'PENCIL_THEME_WORKSPACE');
END;

CREATE TRIGGER team_template_theme_insert
BEFORE INSERT ON team_templates
WHEN json_type(NEW.structure_json, '$.formSettings.themeId') = 'text'
  AND NOT EXISTS (
    SELECT 1 FROM form_themes WHERE workspace_id = NEW.workspace_id
      AND id = json_extract(NEW.structure_json, '$.formSettings.themeId')
  )
BEGIN
  SELECT RAISE(ABORT, 'PENCIL_THEME_WORKSPACE');
END;
