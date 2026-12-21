-- Preserve Stripe session ownership after replacement. No URL, answers or bearer here.
CREATE TABLE checkout_attempts (
  response_id TEXT NOT NULL REFERENCES responses(id) ON DELETE CASCADE,
  attempt INTEGER NOT NULL,
  livemode INTEGER NOT NULL,
  session_id TEXT UNIQUE,
  started_at TEXT,
  operation_hash TEXT,
  claim_until TEXT,
  ending_at TEXT,
  ended_at TEXT,
  conflict_session_id TEXT,
  conflict_event_id TEXT,
  PRIMARY KEY(response_id, attempt)
);

-- Older attempts have no provable create window or expiry receipt.
INSERT INTO checkout_attempts(response_id,attempt,livemode,session_id)
  SELECT response_id,attempt,livemode,checkout_session_id FROM response_payments;

CREATE TRIGGER checkout_session_bound AFTER UPDATE OF checkout_session_id ON response_payments
WHEN NEW.checkout_session_id IS NOT NULL AND OLD.checkout_session_id IS NULL
BEGIN
  UPDATE checkout_attempts SET session_id=NEW.checkout_session_id,claim_until=NULL
    WHERE response_id=NEW.response_id AND attempt=NEW.attempt;
END;
