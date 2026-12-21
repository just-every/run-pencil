-- Only a separate respondent request creates a row. No recipient, answers,
-- checkout URL or plaintext capability. Bind the original save or attempt.
CREATE TABLE resume_reminders (
  id TEXT PRIMARY KEY NOT NULL,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  flow_id TEXT NOT NULL REFERENCES flows(id),
  revision_id TEXT NOT NULL REFERENCES flow_revisions(id),
  participant_id TEXT NOT NULL REFERENCES invitation_participants(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN ('form','checkout')),
  save_id TEXT REFERENCES respondent_saves(session_id) ON DELETE CASCADE,
  response_id TEXT REFERENCES responses(id) ON DELETE CASCADE,
  attempt INTEGER,
  contact_version TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  requested_at TEXT NOT NULL,
  withdrawn_at TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  delivery TEXT NOT NULL DEFAULT 'requested' CHECK(delivery IN ('requested','queued','cancelled','unknown','accepted','rejected')),
  reason TEXT,
  sponsor_id TEXT,
  operation TEXT,
  due_at TEXT,
  attempted_at TEXT,
  token_hash TEXT UNIQUE,
  UNIQUE(participant_id,kind),
  CHECK((kind='form' AND save_id IS NOT NULL AND response_id IS NULL AND attempt IS NULL)
     OR (kind='checkout' AND response_id IS NOT NULL AND attempt IS NOT NULL AND save_id IS NULL))
);
CREATE INDEX resume_reminders_flow ON resume_reminders(workspace_id,flow_id,id);
CREATE INDEX resume_reminders_due ON resume_reminders(due_at) WHERE delivery='queued';
CREATE INDEX resume_reminders_save ON resume_reminders(save_id);
CREATE INDEX resume_reminders_response ON resume_reminders(response_id);

CREATE TRIGGER resume_reminder_sponsor_erased AFTER DELETE ON operators BEGIN
  UPDATE resume_reminders SET sponsor_id=NULL WHERE sponsor_id=OLD.id;
END;
CREATE TRIGGER resume_reminder_erasure AFTER UPDATE OF token,contact_id ON invitation_participants
WHEN NEW.token IS NULL OR NEW.contact_id IS NOT OLD.contact_id BEGIN
  DELETE FROM resume_reminders WHERE participant_id=OLD.id;
END;
CREATE TRIGGER resume_reminder_replaced AFTER UPDATE OF delivery_id ON respondent_saves
WHEN NEW.delivery_id!=OLD.delivery_id BEGIN
  DELETE FROM resume_reminders WHERE save_id=OLD.session_id;
END;
-- Opting out and later renewing must never reactivate a request.
CREATE TRIGGER resume_reminder_suppressed AFTER UPDATE OF opted_out_at,email ON distribution_contacts
WHEN NEW.opted_out_at IS NOT NULL OR OLD.email!=NEW.email BEGIN
  UPDATE resume_reminders SET withdrawn_at=strftime('%Y-%m-%dT%H:%M:%fZ','now'),token_hash=NULL,version=version+1,
    delivery=CASE WHEN attempted_at IS NULL THEN 'cancelled' ELSE delivery END,reason='suppressed'
    WHERE participant_id IN (SELECT id FROM invitation_participants WHERE contact_id=NEW.id) AND withdrawn_at IS NULL;
END;
