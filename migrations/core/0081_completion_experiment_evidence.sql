-- Experiment completions follow their retained response through review and erasure.
CREATE TABLE completion_experiment_responses (
  response_id TEXT PRIMARY KEY NOT NULL REFERENCES responses(id) ON DELETE CASCADE,
  experiment_id TEXT NOT NULL REFERENCES completion_experiments(id),
  ends_at TEXT NOT NULL
);

CREATE INDEX completion_experiment_responses_experiment ON completion_experiment_responses(experiment_id);

DROP TRIGGER completion_experiment_submission;

CREATE TRIGGER completion_experiment_submission
AFTER UPDATE OF completed_at ON respondent_sessions
WHEN OLD.completed_at IS NULL AND NEW.completed_at IS NOT NULL
BEGIN
  INSERT INTO completion_experiment_responses (response_id, experiment_id, ends_at)
  SELECT r.id, e.experiment_id, e.ends_at
  FROM completion_experiment_sessions e JOIN responses r ON r.session_id = e.session_id
  WHERE e.session_id = NEW.id AND NEW.completed_at < e.ends_at
    AND strftime('%Y-%m-%dT%H:%M:%fZ', 'now') < e.ends_at;
END;
