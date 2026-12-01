ALTER TABLE revision_step_metric_counters ADD COLUMN timed_exits INTEGER NOT NULL DEFAULT 0;
ALTER TABLE revision_step_metric_counters ADD COLUMN total_exit_milliseconds INTEGER NOT NULL DEFAULT 0;

DROP TRIGGER respondent_session_progress_visit;

-- Measure from the first arrival at a question to the first new step after it.
-- Ignore returns to an earlier step and gaps longer than thirty minutes.
CREATE TRIGGER respondent_session_progress_visit
INSTEAD OF UPDATE OF furthest_step_id ON respondent_session_progress
WHEN NEW.furthest_step_id IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM respondent_session_step_events
  WHERE session_id = OLD.id AND step_stable_id = NEW.furthest_step_id
)
BEGIN
  UPDATE revision_step_metric_counters
  SET timed_exits = timed_exits + 1,
      total_exit_milliseconds = total_exit_milliseconds +
        ROUND((julianday(NEW.updated_at) - julianday(OLD.updated_at)) * 86400000)
  WHERE revision_id = OLD.revision_id AND step_stable_id = OLD.furthest_step_id
    AND (julianday(NEW.updated_at) - julianday(OLD.updated_at)) * 86400 BETWEEN 1 AND 1800
    AND EXISTS (SELECT 1 FROM flow_steps
      WHERE revision_id = OLD.revision_id AND stable_id = OLD.furthest_step_id AND kind = 'question')
    AND EXISTS (SELECT 1 FROM respondent_session_step_events
      WHERE session_id = OLD.id AND step_stable_id = OLD.furthest_step_id AND created_at = OLD.updated_at);

  INSERT INTO revision_step_metric_counters (
    id, revision_id, step_stable_id, reached, dropped, created_at, updated_at
  ) VALUES (
    'step-metric-' || OLD.revision_id || '-' || NEW.furthest_step_id,
    OLD.revision_id, NEW.furthest_step_id, 1, 0, NEW.updated_at, NEW.updated_at
  )
  ON CONFLICT(revision_id, step_stable_id) DO UPDATE
    SET reached = reached + 1, updated_at = excluded.updated_at;

  INSERT INTO respondent_session_step_events (
    id, session_id, revision_id, step_stable_id, counted_at, created_at
  ) VALUES (
    'event-' || OLD.id || '-' || NEW.furthest_step_id,
    OLD.id, OLD.revision_id, NEW.furthest_step_id, NEW.updated_at, NEW.updated_at
  );
END;

-- An observed final question exit is tied to the accepted submission and
-- removed with it. The ordinary progress counters remain anonymous.
CREATE TABLE response_final_step_timing (
  response_id TEXT PRIMARY KEY NOT NULL REFERENCES responses(id) ON DELETE CASCADE,
  revision_id TEXT NOT NULL REFERENCES flow_revisions(id),
  step_stable_id TEXT NOT NULL,
  milliseconds INTEGER NOT NULL CHECK(milliseconds BETWEEN 1000 AND 1800000)
);

CREATE INDEX response_final_step_timing_question ON response_final_step_timing(revision_id, step_stable_id);
