-- Large first sections can exceed D1's row size as a single JSON value.
CREATE TABLE respondent_handoff_answer_chunks (
  session_id TEXT NOT NULL REFERENCES respondent_handoffs(session_id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  content TEXT NOT NULL,
  PRIMARY KEY (session_id, position)
);

CREATE TRIGGER respondent_handoff_chunks_completed AFTER UPDATE OF response_id ON respondent_handoffs
WHEN NEW.response_id IS NOT NULL BEGIN
  DELETE FROM respondent_handoff_answer_chunks WHERE session_id = NEW.session_id;
END;
