-- Publication dates already belong to flow_revisions. Never reconstruct a
-- sequence of closes and reopens from the mutable admission columns.
CREATE TABLE flow_admissions (
  revision_id TEXT NOT NULL REFERENCES flow_revisions(id) ON DELETE CASCADE,
  sequence INTEGER NOT NULL,
  changed_at TEXT NOT NULL,
  reason TEXT NOT NULL CHECK(reason IN ('published','manual','reopened','deadline','target','archive','restored','closed')),
  PRIMARY KEY(revision_id,sequence)
);

-- The installer creates its first publication directly. A private import
-- starts closed in a draft flow and is never evidence of public admission.
CREATE TRIGGER admission_first_publish AFTER INSERT ON flow_revisions
WHEN NEW.state='published' AND NEW.is_current=1 AND NEW.published_at IS NOT NULL
  AND NEW.admission_closed_at IS NULL AND EXISTS(SELECT 1 FROM flows WHERE id=NEW.flow_id AND status='open')
BEGIN
  INSERT INTO flow_admissions VALUES(NEW.id,1,NEW.published_at,'published');
END;

-- All writers, including response and payment target checks, commit the
-- transition with the revision. Repeated close attempts leave no event.
CREATE TRIGGER admission_transition AFTER UPDATE OF state,admission_closed_at ON flow_revisions
WHEN NEW.state='published' AND NEW.admission_close_reason IS NOT 'archive'
  AND (OLD.state='draft' OR (OLD.admission_closed_at IS NULL) != (NEW.admission_closed_at IS NULL))
  AND NOT EXISTS(SELECT 1 FROM form_import_revisions WHERE revision_id=NEW.id)
BEGIN
  INSERT INTO flow_admissions
  SELECT NEW.id,coalesce(max(sequence),0)+1,NEW.updated_at,
    iif(OLD.state='draft','published',iif(NEW.admission_closed_at IS NULL,'reopened',coalesce(NEW.admission_close_reason,'closed')))
  FROM flow_admissions WHERE revision_id=NEW.id;
END;

-- Archive can follow a close. Restore never reopens a publication.
CREATE TRIGGER admission_archive AFTER UPDATE OF status ON flows
WHEN OLD.status!=NEW.status AND (OLD.status='archived' OR NEW.status='archived')
BEGIN
  INSERT INTO flow_admissions
  SELECT v.id,(SELECT coalesce(max(sequence),0)+1 FROM flow_admissions WHERE revision_id=v.id),
    NEW.updated_at,iif(NEW.status='archived','archive','restored')
  FROM flow_revisions v WHERE v.flow_id=NEW.id AND v.state='published' AND v.is_current=1
    AND NOT EXISTS(SELECT 1 FROM form_import_revisions WHERE revision_id=v.id);
END;

-- 0043 destroys private saves on closure and 0085 cascades the request.
-- Keep only the terminal fact for an explicit request, never the save,
-- destination, bearer, operation, retry authority or private answers.
CREATE TABLE ended_form_reminders (
  id TEXT PRIMARY KEY NOT NULL,
  participant_id TEXT NOT NULL REFERENCES invitation_participants(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  requested_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  withdrawn_at TEXT,
  attempted_at TEXT,
  delivery TEXT NOT NULL CHECK(delivery IN ('cancelled','accepted','unknown','rejected','rate_limited')),
  delivery_reason TEXT,
  manager_scope TEXT,
  ended_at TEXT NOT NULL,
  reason TEXT NOT NULL CHECK(reason IN ('closed','archived','target','deadline','collector','expired','save_replaced'))
);
CREATE INDEX ended_form_participant ON ended_form_reminders(participant_id);

CREATE TRIGGER reminder_save_ended BEFORE DELETE ON respondent_saves
WHEN OLD.response_id IS NULL AND OLD.participant_id IS NOT NULL
BEGIN
  INSERT INTO ended_form_reminders
  SELECT r.id,p.id,r.version+1,r.requested_at,r.expires_at,r.withdrawn_at,r.attempted_at,
    iif(r.delivery IN ('requested','queued'),'cancelled',iif(r.reason='rate_limited','rate_limited',r.delivery)),
    r.reason,r.manager_scope,strftime('%Y-%m-%dT%H:%M:%fZ','now'),
    CASE WHEN v.admission_close_reason='archive' THEN 'archived'
         WHEN v.admission_close_reason IN ('target','deadline') THEN v.admission_close_reason
         WHEN v.admission_closed_at IS NOT NULL THEN 'closed'
         WHEN c.closed_at IS NOT NULL THEN 'collector' ELSE 'expired' END
  FROM resume_reminders r JOIN invitation_participants p ON p.id=r.participant_id
  JOIN flow_revisions v ON v.id=r.revision_id
  LEFT JOIN invitation_launch_collector lc ON lc.launch_id=p.launch_id
  LEFT JOIN collectors c ON c.id=lc.collector_id
  WHERE r.save_id=OLD.session_id AND p.token IS NOT NULL AND p.contact_id IS NOT NULL
    AND (v.admission_closed_at IS NOT NULL OR c.closed_at IS NOT NULL
      OR (r.expires_at<=strftime('%Y-%m-%dT%H:%M:%fZ','now')
        AND NOT EXISTS(SELECT 1 FROM form_retention WHERE flow_id=v.flow_id)));
END;

CREATE TRIGGER reminder_save_replaced BEFORE UPDATE OF delivery_id ON respondent_saves
WHEN OLD.delivery_id!=NEW.delivery_id
BEGIN
  INSERT INTO ended_form_reminders
  SELECT r.id,p.id,r.version+1,r.requested_at,r.expires_at,r.withdrawn_at,r.attempted_at,
    iif(r.delivery IN ('requested','queued'),'cancelled',iif(r.reason='rate_limited','rate_limited',r.delivery)),
    r.reason,r.manager_scope,strftime('%Y-%m-%dT%H:%M:%fZ','now'),'save_replaced'
  FROM resume_reminders r JOIN invitation_participants p ON p.id=r.participant_id
  WHERE r.save_id=OLD.session_id AND p.token IS NOT NULL AND p.contact_id IS NOT NULL;
END;

CREATE TRIGGER ended_form_erased AFTER UPDATE OF token,contact_id ON invitation_participants
WHEN NEW.token IS NULL OR NEW.contact_id IS NOT OLD.contact_id
BEGIN
  DELETE FROM ended_form_reminders WHERE participant_id=OLD.id;
END;
