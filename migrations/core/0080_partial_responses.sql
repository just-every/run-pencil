-- The response ledger only holds final submissions. Partial snapshots have their
-- own custody so session token expiry and legal hold can run independently.
ALTER TABLE respondent_sessions ADD COLUMN partial_capture_ended INTEGER NOT NULL DEFAULT 0 CHECK(partial_capture_ended IN (0,1));

CREATE TABLE partial_responses (
  session_id TEXT PRIMARY KEY NOT NULL,
  revision_id TEXT NOT NULL REFERENCES flow_revisions(id) ON DELETE CASCADE,
  last_step_id TEXT NOT NULL,
  capture_id TEXT NOT NULL,
  participant_id TEXT REFERENCES invitation_participants(id) ON DELETE SET NULL,
  identity_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE INDEX partial_responses_revision ON partial_responses(revision_id, session_id);
CREATE INDEX partial_responses_expiry ON partial_responses(expires_at, session_id);

CREATE TABLE partial_response_answers (
  session_id TEXT NOT NULL REFERENCES partial_responses(session_id) ON DELETE CASCADE,
  step_id TEXT NOT NULL,
  value_json TEXT NOT NULL,
  PRIMARY KEY(session_id, step_id)
);

CREATE TRIGGER partial_response_submitted AFTER INSERT ON responses BEGIN
  DELETE FROM partial_responses WHERE session_id=NEW.session_id;
END;
CREATE TRIGGER partial_response_rebound AFTER UPDATE OF session_id ON responses
WHEN NEW.session_id IS NOT OLD.session_id BEGIN
  DELETE FROM partial_responses WHERE session_id=NEW.session_id;
END;

DROP TRIGGER retention_response_deleted;
DROP TRIGGER retention_save_deleted;
DROP INDEX retention_notices_due;
ALTER TABLE retention_notices RENAME TO retention_notices_previous;
CREATE TABLE retention_notices (
  flow_id TEXT NOT NULL REFERENCES form_retention(flow_id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN ('response','save','partial')),
  item_id TEXT NOT NULL,
  policy_version INTEGER NOT NULL,
  notified_at TEXT NOT NULL,
  delete_after TEXT NOT NULL,
  PRIMARY KEY(flow_id,kind,item_id)
);
INSERT INTO retention_notices SELECT * FROM retention_notices_previous;
DROP TABLE retention_notices_previous;
CREATE INDEX retention_notices_due ON retention_notices(delete_after);
CREATE TRIGGER retention_response_deleted AFTER DELETE ON responses BEGIN
  DELETE FROM retention_notices WHERE kind='response' AND item_id=OLD.id;
END;
CREATE TRIGGER retention_save_deleted AFTER DELETE ON respondent_saves BEGIN
  DELETE FROM retention_notices WHERE kind='save' AND item_id=OLD.session_id;
END;
CREATE TRIGGER retention_partial_deleted AFTER DELETE ON partial_responses BEGIN
  DELETE FROM retention_notices WHERE kind='partial' AND item_id=OLD.session_id;
END;
