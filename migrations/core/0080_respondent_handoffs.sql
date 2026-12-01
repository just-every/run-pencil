CREATE TABLE respondent_handoffs (
  session_id TEXT PRIMARY KEY NOT NULL,
  revision_id TEXT NOT NULL REFERENCES flow_revisions(id),
  first_token_hash TEXT,
  token_hash TEXT UNIQUE,
  request_hash TEXT,
  answers_json TEXT,
  quarantine_reason TEXT,
  response_id TEXT REFERENCES responses(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL
);

-- Admission and transfer of write access are one statement.
CREATE TRIGGER respondent_handoff_created AFTER INSERT ON respondent_handoffs
WHEN NEW.token_hash IS NOT NULL BEGIN
  UPDATE respondent_sessions SET session_token_hash = NEW.token_hash WHERE id = NEW.session_id;
END;

CREATE TRIGGER respondent_handoff_completed AFTER INSERT ON responses BEGIN
  UPDATE respondent_handoffs SET response_id = NEW.id, answers_json = NULL, quarantine_reason = NULL
    WHERE session_id = NEW.session_id AND token_hash = NEW.session_token_hash;
END;

CREATE TRIGGER respondent_handoff_session_deleted AFTER DELETE ON respondent_sessions BEGIN
  DELETE FROM respondent_handoffs WHERE session_id = OLD.id AND response_id IS NULL;
END;

CREATE TRIGGER respondent_handoff_revision_closed AFTER UPDATE OF admission_closed_at ON flow_revisions
WHEN NEW.admission_closed_at IS NOT NULL BEGIN
  DELETE FROM respondent_handoffs WHERE revision_id = NEW.id AND response_id IS NULL;
END;

CREATE TRIGGER respondent_handoff_collector_closed AFTER UPDATE OF closed_at ON collectors
WHEN NEW.closed_at IS NOT NULL BEGIN
  DELETE FROM respondent_handoffs WHERE response_id IS NULL AND session_id IN (
    SELECT session_id FROM session_collector WHERE collector_id = NEW.id);
END;

CREATE INDEX respondent_handoffs_revision ON respondent_handoffs(revision_id);
CREATE INDEX respondent_handoffs_response ON respondent_handoffs(response_id);
