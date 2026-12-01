ALTER TABLE submission_approval_plans ADD COLUMN notify_respondent INTEGER NOT NULL DEFAULT 0 CHECK(notify_respondent IN (0,1));
ALTER TABLE submission_approval_steps ADD COLUMN notify_respondent INTEGER NOT NULL DEFAULT 0 CHECK(notify_respondent IN (0,1));

CREATE TABLE approval_notice_deliveries (
 id TEXT PRIMARY KEY,
 response_id TEXT NOT NULL REFERENCES responses(id) ON DELETE CASCADE,
 step_id TEXT NOT NULL UNIQUE REFERENCES submission_approval_steps(id) ON DELETE CASCADE,
 recipient TEXT,
 message_json TEXT NOT NULL CHECK(json_valid(message_json)),
 status TEXT NOT NULL CHECK(status IN ('pending','sending','sent','failed','unknown','cancelled')),
 attempts INTEGER NOT NULL DEFAULT 0,
 first_attempt_at TEXT, last_attempt_at TEXT, available_at TEXT NOT NULL,
 provider_id TEXT, reason TEXT,
 armed INTEGER NOT NULL DEFAULT 0 CHECK(armed IN (0,1)),
 created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX approval_notices_due ON approval_notice_deliveries(status,armed,available_at);
CREATE INDEX approval_notices_response ON approval_notice_deliveries(response_id);

CREATE TABLE approval_notice_attempts (
 id TEXT PRIMARY KEY,
 delivery_id TEXT NOT NULL REFERENCES approval_notice_deliveries(id) ON DELETE CASCADE,
 ordinal INTEGER NOT NULL, event TEXT NOT NULL,
 provider TEXT, provider_code TEXT, created_at TEXT NOT NULL,
 UNIQUE(delivery_id,ordinal,event)
);
CREATE TRIGGER erase_approval_notice_capture BEFORE DELETE ON approval_notice_deliveries BEGIN
 DELETE FROM rer_mail_development_outbox WHERE json_extract(message,'$.deliveryId')=OLD.id;
END;

-- This is a final outcome. Approval of an intermediate or parallel step does not notify the respondent.
CREATE TRIGGER submission_approval_notice AFTER UPDATE OF decision ON submission_approval_steps
WHEN OLD.decision IS NULL AND NEW.decision IS NOT NULL AND NEW.notify_respondent=1
 AND (NEW.decision<>'approved' OR NOT EXISTS(SELECT 1 FROM submission_approval_steps s
  WHERE s.response_id=NEW.response_id AND s.response_version=NEW.response_version AND s.decision IS NULL))
BEGIN
 INSERT INTO approval_notice_deliveries(id,response_id,step_id,message_json,status,available_at,armed,created_at,updated_at)
 SELECT 'approval-notice:'||NEW.id,r.id,NEW.id,
   json_object('subject','Submission review outcome','text',m.text,'html','<p>'||m.text||'</p>'),
   'pending',NEW.decided_at,1,NEW.decided_at,NEW.decided_at
 FROM responses r JOIN flow_revisions v ON v.id=r.revision_id
 CROSS JOIN (SELECT CASE NEW.decision
  WHEN 'approved' THEN 'Your submission was approved.'
  WHEN 'rejected' THEN 'Your submission was rejected.'
  WHEN 'changes_requested' THEN 'Your submission was reviewed and changes were requested.' END AS text) m
 WHERE r.id=NEW.response_id AND r.notification_eligible=1 AND json_extract(v.form_settings_json,'$.confirmation.enabled')=1;
END;
