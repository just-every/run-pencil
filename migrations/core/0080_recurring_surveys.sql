CREATE TABLE survey_schedules (
 id TEXT PRIMARY KEY NOT NULL,
 flow_id TEXT NOT NULL REFERENCES flows(id) ON DELETE CASCADE,
 operator_id TEXT REFERENCES operators(id) ON DELETE SET NULL,
 name TEXT NOT NULL,
 zone TEXT NOT NULL,
 cadence TEXT NOT NULL CHECK(cadence IN ('weekly','monthly','quarterly','cron')),
 first_local TEXT NOT NULL,
 cron TEXT,
 channel TEXT NOT NULL CHECK(channel IN ('email','public')),
 segment_id TEXT REFERENCES distribution_segments(id) ON DELETE SET NULL,
 created_at TEXT NOT NULL,
 stopped_at TEXT,
 armed INTEGER NOT NULL DEFAULT 1 CHECK(armed IN (0,1))
);
CREATE INDEX survey_schedules_flow ON survey_schedules(flow_id,created_at);

CREATE TABLE survey_occurrences (
 id TEXT PRIMARY KEY NOT NULL,
 schedule_id TEXT NOT NULL REFERENCES survey_schedules(id) ON DELETE CASCADE,
 due_at TEXT NOT NULL,
 notice_at TEXT NOT NULL,
 state TEXT NOT NULL CHECK(state IN ('scheduled','launching','launched','skipped','failed')),
 notice_state TEXT NOT NULL DEFAULT 'pending' CHECK(notice_state IN ('pending','sending','sent','failed','unknown','cancelled')),
 notice_claimed_at TEXT,
 launched_at TEXT,
 revision_id TEXT REFERENCES flow_revisions(id),
 collector_id TEXT UNIQUE REFERENCES collectors(id),
 reason TEXT,
 UNIQUE(schedule_id,due_at)
);
CREATE INDEX survey_occurrences_due ON survey_occurrences(due_at) WHERE state IN ('scheduled','launching');
CREATE INDEX survey_occurrences_notice ON survey_occurrences(notice_at) WHERE state='scheduled' AND notice_state='pending';
CREATE INDEX survey_occurrences_claim ON survey_occurrences(notice_claimed_at) WHERE notice_state='sending';
CREATE UNIQUE INDEX survey_occurrences_active ON survey_occurrences(schedule_id) WHERE state IN ('scheduled','launching');

-- Preserve the original one-off (revision, contact) uniqueness constraint.
-- Recurring launches freeze one candidate per contact per occurrence instead.
ALTER TABLE invitation_participants ADD COLUMN recurring_contact_id TEXT REFERENCES distribution_contacts(id) CHECK(recurring_contact_id IS NULL OR contact_id IS NULL);
ALTER TABLE invitation_participants ADD COLUMN recipient_contact_id TEXT GENERATED ALWAYS AS (coalesce(contact_id,recurring_contact_id)) VIRTUAL;
CREATE INDEX invitation_participants_recipient ON invitation_participants(recipient_contact_id,workspace_id);
CREATE UNIQUE INDEX recurring_participant_contact ON invitation_participants(launch_id,recurring_contact_id) WHERE recurring_contact_id IS NOT NULL;

CREATE TRIGGER recurring_participant_response_erasure AFTER UPDATE OF token ON invitation_participants
 WHEN NEW.token IS NULL AND NEW.recurring_contact_id IS NOT NULL
 BEGIN
  UPDATE invitation_participants SET recurring_contact_id=NULL WHERE id=NEW.id;
 END;

-- An imported flow with an operator's schedule cannot be silently undone.
CREATE TRIGGER survey_schedule_flow_delete BEFORE DELETE ON flows
 WHEN EXISTS(SELECT 1 FROM survey_schedules WHERE flow_id=OLD.id)
 BEGIN
  SELECT RAISE(ABORT,'NATIVE_EDIT_CONFLICT: recurring survey configuration exists');
 END;

-- Keep participant status filters consistent after contact changes.
DROP TRIGGER reporting_distribution_contacts_insert;
CREATE TRIGGER reporting_distribution_contacts_insert AFTER INSERT ON distribution_contacts BEGIN
 UPDATE reporting_generations SET generation = generation + 1 WHERE workspace_id IN (SELECT workspace_id FROM (SELECT r.workspace_id,r.flow_id, CASE WHEN r.source = 'imported' THEN max(r.completed_at,r.released_at,t.committed_at) ELSE max(r.completed_at,r.released_at) END AS eligible_at FROM responses r LEFT JOIN form_import_targets t ON t.target_id = r.id AND t.kind = 'response' AND t.workspace_id = r.workspace_id WHERE r.state = 'released' AND r.released_at IS NOT NULL AND (r.source != 'imported' OR t.committed_at IS NOT NULL) AND r.participant_id IN (SELECT id FROM invitation_participants WHERE recipient_contact_id = NEW.id)));
 INSERT INTO reporting_changes(workspace_id,flow_id,eligible_at,generation)
 SELECT changed.workspace_id,changed.flow_id,changed.eligible_at,g.generation FROM (SELECT r.workspace_id,r.flow_id, CASE WHEN r.source = 'imported' THEN max(r.completed_at,r.released_at,t.committed_at) ELSE max(r.completed_at,r.released_at) END AS eligible_at FROM responses r LEFT JOIN form_import_targets t ON t.target_id = r.id AND t.kind = 'response' AND t.workspace_id = r.workspace_id WHERE r.state = 'released' AND r.released_at IS NOT NULL AND (r.source != 'imported' OR t.committed_at IS NOT NULL) AND r.participant_id IN (SELECT id FROM invitation_participants WHERE recipient_contact_id = NEW.id)) changed
 JOIN reporting_generations g ON g.workspace_id = changed.workspace_id WHERE changed.eligible_at IS NOT NULL
 ON CONFLICT(workspace_id,flow_id,eligible_at) DO UPDATE SET generation = excluded.generation;
END;
DROP TRIGGER reporting_distribution_contacts_update;
CREATE TRIGGER reporting_distribution_contacts_update BEFORE UPDATE ON distribution_contacts BEGIN
 UPDATE reporting_generations SET generation = generation + 1 WHERE workspace_id IN (SELECT workspace_id FROM (SELECT r.workspace_id,r.flow_id, CASE WHEN r.source = 'imported' THEN max(r.completed_at,r.released_at,t.committed_at) ELSE max(r.completed_at,r.released_at) END AS eligible_at FROM responses r LEFT JOIN form_import_targets t ON t.target_id = r.id AND t.kind = 'response' AND t.workspace_id = r.workspace_id WHERE r.state = 'released' AND r.released_at IS NOT NULL AND (r.source != 'imported' OR t.committed_at IS NOT NULL) AND r.participant_id IN (SELECT id FROM invitation_participants WHERE recipient_contact_id = OLD.id) UNION SELECT r.workspace_id,r.flow_id, CASE WHEN r.source = 'imported' THEN max(r.completed_at,r.released_at,t.committed_at) ELSE max(r.completed_at,r.released_at) END AS eligible_at FROM responses r LEFT JOIN form_import_targets t ON t.target_id = r.id AND t.kind = 'response' AND t.workspace_id = r.workspace_id WHERE r.state = 'released' AND r.released_at IS NOT NULL AND (r.source != 'imported' OR t.committed_at IS NOT NULL) AND r.participant_id IN (SELECT id FROM invitation_participants WHERE recipient_contact_id = NEW.id)));
 INSERT INTO reporting_changes(workspace_id,flow_id,eligible_at,generation)
 SELECT changed.workspace_id,changed.flow_id,changed.eligible_at,g.generation FROM (SELECT r.workspace_id,r.flow_id, CASE WHEN r.source = 'imported' THEN max(r.completed_at,r.released_at,t.committed_at) ELSE max(r.completed_at,r.released_at) END AS eligible_at FROM responses r LEFT JOIN form_import_targets t ON t.target_id = r.id AND t.kind = 'response' AND t.workspace_id = r.workspace_id WHERE r.state = 'released' AND r.released_at IS NOT NULL AND (r.source != 'imported' OR t.committed_at IS NOT NULL) AND r.participant_id IN (SELECT id FROM invitation_participants WHERE recipient_contact_id = OLD.id) UNION SELECT r.workspace_id,r.flow_id, CASE WHEN r.source = 'imported' THEN max(r.completed_at,r.released_at,t.committed_at) ELSE max(r.completed_at,r.released_at) END AS eligible_at FROM responses r LEFT JOIN form_import_targets t ON t.target_id = r.id AND t.kind = 'response' AND t.workspace_id = r.workspace_id WHERE r.state = 'released' AND r.released_at IS NOT NULL AND (r.source != 'imported' OR t.committed_at IS NOT NULL) AND r.participant_id IN (SELECT id FROM invitation_participants WHERE recipient_contact_id = NEW.id)) changed
 JOIN reporting_generations g ON g.workspace_id = changed.workspace_id WHERE changed.eligible_at IS NOT NULL
 ON CONFLICT(workspace_id,flow_id,eligible_at) DO UPDATE SET generation = excluded.generation;
END;
DROP TRIGGER reporting_distribution_contacts_delete;
CREATE TRIGGER reporting_distribution_contacts_delete BEFORE DELETE ON distribution_contacts BEGIN
 UPDATE reporting_generations SET generation = generation + 1 WHERE workspace_id IN (SELECT workspace_id FROM (SELECT r.workspace_id,r.flow_id, CASE WHEN r.source = 'imported' THEN max(r.completed_at,r.released_at,t.committed_at) ELSE max(r.completed_at,r.released_at) END AS eligible_at FROM responses r LEFT JOIN form_import_targets t ON t.target_id = r.id AND t.kind = 'response' AND t.workspace_id = r.workspace_id WHERE r.state = 'released' AND r.released_at IS NOT NULL AND (r.source != 'imported' OR t.committed_at IS NOT NULL) AND r.participant_id IN (SELECT id FROM invitation_participants WHERE recipient_contact_id = OLD.id)));
 INSERT INTO reporting_changes(workspace_id,flow_id,eligible_at,generation)
 SELECT changed.workspace_id,changed.flow_id,changed.eligible_at,g.generation FROM (SELECT r.workspace_id,r.flow_id, CASE WHEN r.source = 'imported' THEN max(r.completed_at,r.released_at,t.committed_at) ELSE max(r.completed_at,r.released_at) END AS eligible_at FROM responses r LEFT JOIN form_import_targets t ON t.target_id = r.id AND t.kind = 'response' AND t.workspace_id = r.workspace_id WHERE r.state = 'released' AND r.released_at IS NOT NULL AND (r.source != 'imported' OR t.committed_at IS NOT NULL) AND r.participant_id IN (SELECT id FROM invitation_participants WHERE recipient_contact_id = OLD.id)) changed
 JOIN reporting_generations g ON g.workspace_id = changed.workspace_id WHERE changed.eligible_at IS NOT NULL
 ON CONFLICT(workspace_id,flow_id,eligible_at) DO UPDATE SET generation = excluded.generation;
END;

-- Scheduled collectors have their own history and do not consume manual slots.
DROP TRIGGER collector_named_limit;
CREATE TRIGGER collector_named_limit BEFORE INSERT ON collectors
 WHEN NEW.system_source IS NULL AND NEW.id NOT GLOB 'survey:*' BEGIN
 SELECT RAISE(ABORT,'COLLECTOR_LIMIT_REACHED') WHERE
  (SELECT count(*) FROM collectors WHERE flow_id=NEW.flow_id AND system_source IS NULL AND id NOT GLOB 'survey:*')>=200;
END;
