CREATE TABLE form_themes (
  id TEXT PRIMARY KEY NOT NULL,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name TEXT NOT NULL COLLATE NOCASE,
  appearance_json TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 0,
  UNIQUE (workspace_id, name)
);
