-- One attempt per workflow. No second copy of the address, answers or invitation.
ALTER TABLE submission_workflows ADD COLUMN reply_state TEXT
  CHECK(reply_state IN ('handoff','queued','accepted','unknown','rejected','cancelled'));
ALTER TABLE submission_workflows ADD COLUMN reply_reason TEXT;
ALTER TABLE submission_workflows ADD COLUMN reply_operation TEXT;
ALTER TABLE submission_workflows ADD COLUMN reply_at TEXT;
ALTER TABLE submission_workflows ADD COLUMN reply_due TEXT;
CREATE INDEX submission_reply_due ON submission_workflows(reply_due) WHERE reply_state='queued';
