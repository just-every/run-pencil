CREATE TABLE completion_experiments (
  id TEXT PRIMARY KEY NOT NULL,
  flow_id TEXT NOT NULL REFERENCES flows(id),
  baseline_revision_id TEXT NOT NULL REFERENCES flow_revisions(id),
  variant_revision_id TEXT NOT NULL REFERENCES flow_revisions(id),
  question_id TEXT NOT NULL,
  starts_per_variant INTEGER NOT NULL CHECK(starts_per_variant BETWEEN 2 AND 10000),
  window_minutes INTEGER NOT NULL CHECK(window_minutes BETWEEN 1 AND 1440),
  baseline_starts INTEGER NOT NULL DEFAULT 0 CHECK(baseline_starts BETWEEN 0 AND starts_per_variant),
  variant_starts INTEGER NOT NULL DEFAULT 0 CHECK(variant_starts BETWEEN 0 AND starts_per_variant),
  baseline_completions INTEGER NOT NULL DEFAULT 0 CHECK(baseline_completions BETWEEN 0 AND baseline_starts),
  variant_completions INTEGER NOT NULL DEFAULT 0 CHECK(variant_completions BETWEEN 0 AND variant_starts),
  approved_by TEXT REFERENCES operators(id) ON DELETE SET NULL,
  approved_at TEXT NOT NULL,
  stops_at TEXT,
  winner_revision_id TEXT REFERENCES flow_revisions(id),
  chosen_by TEXT REFERENCES operators(id) ON DELETE SET NULL,
  chosen_at TEXT,
  UNIQUE(flow_id, baseline_revision_id, variant_revision_id),
  CHECK(baseline_revision_id <> variant_revision_id),
  CHECK(winner_revision_id IS NULL OR winner_revision_id IN (baseline_revision_id, variant_revision_id))
);

CREATE TABLE completion_experiment_sessions (
  session_id TEXT PRIMARY KEY NOT NULL REFERENCES respondent_sessions(id) ON DELETE CASCADE,
  experiment_id TEXT NOT NULL REFERENCES completion_experiments(id),
  ends_at TEXT NOT NULL
);

-- Count first-pass released submissions within each respondent's observation window.
-- Session cleanup removes attribution, while the aggregate counts survive.
CREATE TRIGGER completion_experiment_submission
AFTER UPDATE OF completed_at ON respondent_sessions
WHEN OLD.completed_at IS NULL AND NEW.completed_at IS NOT NULL AND NEW.completion_outcome = 'released'
BEGIN
  UPDATE completion_experiments
  SET baseline_completions = baseline_completions + (NEW.revision_id = baseline_revision_id),
      variant_completions = variant_completions + (NEW.revision_id = variant_revision_id)
  WHERE id = (SELECT experiment_id FROM completion_experiment_sessions
              WHERE session_id = NEW.id AND NEW.completed_at < ends_at
                AND strftime('%Y-%m-%dT%H:%M:%fZ', 'now') < ends_at);
END;
