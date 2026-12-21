-- A reference is random and scoped before storage. It is never a bearer link.
CREATE UNIQUE INDEX invitation_job ON invitation_launches(workspace_id,json_extract(policy_json,'$.job'))
  WHERE json_extract(policy_json,'$.job') IS NOT NULL;

CREATE INDEX invitation_snapshot_email ON invitation_participants(workspace_id,lower(trim(email_snapshot)));

-- Refuse future agent enrollment after an address leaves the directory.
-- No recoverable address, contact, grant or reason is needed for matching.
CREATE TABLE invitation_exclusions (
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  fingerprint TEXT NOT NULL,
  PRIMARY KEY(workspace_id,fingerprint)
);

-- Base needs the arguments only while the person can still decide.
CREATE TRIGGER invitation_proposal_finished AFTER UPDATE OF state ON agent_door_approvals
WHEN NEW.state NOT IN ('pending','executing') AND json_extract(NEW.saved,'$.tool')='pencil.flows.invite'
  AND json_type(NEW.saved,'$.args.recipient')='object'
BEGIN
  UPDATE agent_door_approvals SET saved=json_remove(saved,'$.args.recipient') WHERE id=NEW.id;
END;
