CREATE TABLE survey_workspace_settings (
  workspace_id TEXT PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  cooldown_days INTEGER NOT NULL CHECK (cooldown_days BETWEEN 0 AND 365),
  public_key TEXT,
  version INTEGER NOT NULL CHECK (version > 0)
);

CREATE TABLE targeted_surveys (
  flow_id TEXT PRIMARY KEY REFERENCES flows(id) ON DELETE CASCADE,
  enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
  page_path TEXT NOT NULL,
  event_name TEXT NOT NULL,
  attributes_json TEXT NOT NULL,
  sample_percent INTEGER NOT NULL CHECK (sample_percent BETWEEN 0 AND 100),
  cooldown_days INTEGER NOT NULL CHECK (cooldown_days BETWEEN 0 AND 365),
  version INTEGER NOT NULL CHECK (version > 0)
);

-- Expiring frequency state. Neither hash is linked to a response or a session.
CREATE TABLE survey_impressions (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  flow_id TEXT NOT NULL REFERENCES flows(id) ON DELETE CASCADE,
  visitor_hash TEXT NOT NULL,
  subject_hash TEXT,
  shown_at INTEGER NOT NULL
);
CREATE INDEX survey_impressions_visitor ON survey_impressions(workspace_id, visitor_hash, shown_at);
CREATE INDEX survey_impressions_subject ON survey_impressions(workspace_id, subject_hash, shown_at);
CREATE INDEX survey_impressions_expiry ON survey_impressions(shown_at);
