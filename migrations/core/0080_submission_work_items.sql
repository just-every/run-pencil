CREATE TABLE submission_work_items (
 id TEXT PRIMARY KEY,
 response_id TEXT NOT NULL REFERENCES responses(id) ON DELETE CASCADE,
 sequence INTEGER NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('approval','handoff')),
 assignee_id TEXT REFERENCES operators(id) ON DELETE SET NULL,
 escalation_id TEXT REFERENCES operators(id) ON DELETE SET NULL,
 deadline_at TEXT NOT NULL,
 state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','approved','completed','cancelled')),
 armed INTEGER NOT NULL DEFAULT 1 CHECK(armed IN (0,1)),
 created_at TEXT NOT NULL,
 updated_at TEXT NOT NULL,
 UNIQUE(response_id,sequence)
);
CREATE UNIQUE INDEX submission_work_pending ON submission_work_items(response_id) WHERE state='pending';

CREATE TABLE submission_work_mail (
 id TEXT PRIMARY KEY,
 work_id TEXT NOT NULL REFERENCES submission_work_items(id) ON DELETE CASCADE,
 kind TEXT NOT NULL CHECK(kind IN ('reminder','escalation')),
 due_at TEXT NOT NULL,
 available_at TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','sending','sent','failed','unknown','cancelled')),
 attempts INTEGER NOT NULL DEFAULT 0,
 first_attempt_at TEXT,
 last_attempt_at TEXT,
 reason TEXT,
 UNIQUE(work_id,due_at)
);
CREATE INDEX submission_work_mail_ready ON submission_work_mail(available_at,due_at,id) WHERE status='pending';
CREATE INDEX submission_work_mail_in_flight ON submission_work_mail(last_attempt_at) WHERE status='sending';

CREATE TRIGGER submission_work_stopped AFTER UPDATE OF state ON submission_work_items
WHEN NEW.state!='pending' AND OLD.state='pending'
BEGIN
 UPDATE submission_work_mail SET status='cancelled',reason=NULL
 WHERE work_id=NEW.id AND status IN ('pending','sending');
END;
