CREATE TABLE submission_approval_plans (
 flow_id TEXT PRIMARY KEY REFERENCES flows(id) ON DELETE CASCADE,
 version INTEGER NOT NULL CHECK(version >= 1),
 steps_json TEXT NOT NULL CHECK(json_valid(steps_json) AND json_type(steps_json) = 'array'),
 updated_at TEXT NOT NULL
);

CREATE TABLE submission_approval_steps (
 id TEXT PRIMARY KEY,
 response_id TEXT NOT NULL REFERENCES responses(id) ON DELETE CASCADE,
 response_version INTEGER NOT NULL CHECK(response_version >= 1),
 stage INTEGER NOT NULL CHECK(stage BETWEEN 1 AND 8),
 position INTEGER NOT NULL,
 reviewer_operator_id TEXT REFERENCES operators(id) ON DELETE SET NULL,
 external_name TEXT,
 allowed_fields_json TEXT NOT NULL CHECK(json_valid(allowed_fields_json) AND json_type(allowed_fields_json) = 'array'),
 decision TEXT CHECK(decision IN ('approved', 'rejected', 'changes_requested')),
 comment TEXT CHECK(length(comment) BETWEEN 1 AND 2000),
 decided_at TEXT,
 CHECK((decision IS NULL AND comment IS NULL AND decided_at IS NULL)
    OR (decision IS NOT NULL AND comment IS NOT NULL AND decided_at IS NOT NULL)),
 UNIQUE(response_id, response_version, position)
);
CREATE INDEX submission_approval_steps_reviewer ON submission_approval_steps(reviewer_operator_id);

-- Link grants are credentials and are excluded from product archives.
CREATE TABLE submission_approval_links (
 step_id TEXT PRIMARY KEY REFERENCES submission_approval_steps(id) ON DELETE CASCADE,
 nonce TEXT NOT NULL,
 expires_at TEXT NOT NULL
);

-- Keep the private comment on the decision and record only the outcome in the shared audit viewer.
CREATE TRIGGER submission_approval_decided AFTER UPDATE OF decision ON submission_approval_steps
WHEN OLD.decision IS NULL AND NEW.decision IS NOT NULL BEGIN
 INSERT INTO audit_entries(id,workspace_id,kind,actor_operator_id,subject_type,subject_id,details_json,created_at)
 SELECT 'approval-'||NEW.id,r.workspace_id,'submission.approval_decided',NEW.reviewer_operator_id,'response',r.id,
   json_object('decision',NEW.decision,'reviewer',CASE WHEN NEW.external_name IS NULL THEN 'operator' ELSE 'external' END),NEW.decided_at
 FROM responses r WHERE r.id=NEW.response_id;
 DELETE FROM submission_approval_links WHERE step_id=NEW.id;
END;
