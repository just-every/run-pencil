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

-- Ordinary settings updates and access token renewals keep the pairing.
-- Stop or a new binding permanently ends it, even for the same owner.
CREATE TABLE invitation_pairing (
  singleton INTEGER PRIMARY KEY CHECK(singleton=1),
  generation TEXT NOT NULL
);
INSERT INTO invitation_pairing SELECT singleton,hex(randomblob(16)) FROM bs_settings;
CREATE TRIGGER invitation_pair_insert AFTER INSERT ON bs_settings BEGIN
  INSERT OR REPLACE INTO invitation_pairing VALUES(1,hex(randomblob(16)));
END;
CREATE TRIGGER invitation_pair_change AFTER UPDATE ON bs_settings
WHEN NEW.stopped<>OLD.stopped OR NEW.owner_id IS NOT OLD.owner_id
  OR json_extract(NEW.document,'$.sub') IS NOT json_extract(OLD.document,'$.sub')
  OR json_extract(NEW.document,'$.business') IS NOT json_extract(OLD.document,'$.business')
BEGIN
  UPDATE invitation_pairing SET generation=hex(randomblob(16));
END;

-- Revocation outlives the envelope which carried it.
CREATE TRIGGER invitation_revoked AFTER UPDATE OF envelope ON agent_door_state
WHEN json_array_length(NEW.envelope,'$.revoked.consents')>0 OR json_array_length(NEW.envelope,'$.revoked.agents')>0
BEGIN
  UPDATE invitation_launches SET policy_json=json_set(policy_json,'$.withdrawn',1)
    WHERE json_extract(policy_json,'$.job') IS NOT NULL AND json_extract(policy_json,'$.withdrawn') IS NULL
      AND EXISTS(SELECT 1 FROM agent_door_audit op WHERE op.id=json_extract(policy_json,'$.agentOperation')
        AND (op.agent IN (SELECT value FROM json_each(NEW.envelope,'$.revoked.agents'))
          OR json_extract(op.row,'$.consent') IN (SELECT value FROM json_each(NEW.envelope,'$.revoked.consents'))));
END;
