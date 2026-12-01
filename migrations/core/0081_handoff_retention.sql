ALTER TABLE respondent_handoffs ADD COLUMN created_at TEXT;

UPDATE respondent_handoffs SET created_at = (
  SELECT s.updated_at FROM respondent_sessions s WHERE s.id = respondent_handoffs.session_id
);

CREATE TRIGGER retention_handoff_deleted AFTER DELETE ON respondent_handoffs BEGIN
  DELETE FROM retention_notices WHERE kind = 'save' AND item_id = OLD.session_id;
END;

CREATE TRIGGER retention_handoff_completed AFTER UPDATE OF response_id ON respondent_handoffs
WHEN NEW.response_id IS NOT NULL BEGIN
  DELETE FROM retention_notices WHERE kind = 'save' AND item_id = NEW.session_id;
END;

-- Closing admission revokes links immediately. Pending answers governed by an
-- owner policy stay in private custody until its notice and hold rules allow erasure.
DROP TRIGGER respondent_handoff_revision_closed;
CREATE TRIGGER respondent_handoff_revision_closed AFTER UPDATE OF admission_closed_at ON flow_revisions
WHEN NEW.admission_closed_at IS NOT NULL BEGIN
  UPDATE respondent_sessions SET session_token_hash = NULL WHERE id IN (
    SELECT session_id FROM respondent_handoffs WHERE revision_id = NEW.id AND response_id IS NULL);
  DELETE FROM respondent_handoffs WHERE revision_id = NEW.id AND response_id IS NULL
    AND NOT EXISTS (SELECT 1 FROM form_retention WHERE flow_id = NEW.flow_id);
  UPDATE respondent_handoffs SET first_token_hash = NULL, token_hash = NULL, request_hash = NULL
    WHERE revision_id = NEW.id AND response_id IS NULL;
END;

DROP TRIGGER respondent_handoff_collector_closed;
CREATE TRIGGER respondent_handoff_collector_closed AFTER UPDATE OF closed_at ON collectors
WHEN NEW.closed_at IS NOT NULL BEGIN
  UPDATE respondent_sessions SET session_token_hash = NULL WHERE id IN (
    SELECT h.session_id FROM respondent_handoffs h
    JOIN session_collector c ON c.session_id = h.session_id
    WHERE h.response_id IS NULL AND c.collector_id = NEW.id);
  DELETE FROM respondent_handoffs WHERE response_id IS NULL AND session_id IN (
    SELECT session_id FROM session_collector WHERE collector_id = NEW.id)
    AND NOT EXISTS (SELECT 1 FROM form_retention WHERE flow_id = NEW.flow_id);
  UPDATE respondent_handoffs SET first_token_hash = NULL, token_hash = NULL, request_hash = NULL
    WHERE response_id IS NULL AND session_id IN (
      SELECT session_id FROM session_collector WHERE collector_id = NEW.id);
END;
