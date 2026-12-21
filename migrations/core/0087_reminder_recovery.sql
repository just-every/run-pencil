-- Only a new, confirmed refusal can set retry_at. Never infer one from
-- rejected rows, old due dates, interrupted claims or missing receipts.
ALTER TABLE resume_reminders ADD COLUMN retry_at TEXT;
ALTER TABLE resume_reminders ADD COLUMN manager_scope TEXT;
ALTER TABLE resume_reminders ADD COLUMN first_operation TEXT;

-- Earlier queued decisions cannot prove the pairing that authorized them.
-- Never adopt one under the manager present at the next timer tick.
UPDATE resume_reminders SET delivery='cancelled',reason='unbound_authority',
  due_at=NULL,version=version+1 WHERE delivery='queued';

-- A later envelope can omit a revocation. End both waiting and requeued
-- work, including a refusal that arrives after the revocation.
CREATE TRIGGER resume_reminder_revoked AFTER UPDATE OF envelope ON agent_door_state
WHEN json_array_length(NEW.envelope,'$.revoked.consents')>0 OR json_array_length(NEW.envelope,'$.revoked.agents')>0
BEGIN
  UPDATE resume_reminders SET retry_at=NULL,reason='authority_revoked',version=version+1,
    delivery=iif(delivery='queued','cancelled',delivery)
    WHERE withdrawn_at IS NULL AND (delivery IN ('queued','unknown') OR retry_at IS NOT NULL)
      AND EXISTS(SELECT 1 FROM agent_door_audit op WHERE op.id IN (operation,first_operation)
        AND (op.agent IN (SELECT value FROM json_each(NEW.envelope,'$.revoked.agents'))
          OR json_extract(op.row,'$.consent') IN (SELECT value FROM json_each(NEW.envelope,'$.revoked.consents'))));
END;

-- 0085 treated every attempted row as terminal. A queued recovery also
-- has an earlier attempted_at and must leave the timer on suppression.
CREATE TRIGGER resume_recovery_withdrawn AFTER UPDATE OF withdrawn_at ON resume_reminders
WHEN NEW.withdrawn_at IS NOT NULL AND OLD.withdrawn_at IS NULL
BEGIN
  UPDATE resume_reminders SET retry_at=NULL,
    delivery=iif(delivery='queued','cancelled',delivery) WHERE id=NEW.id;
END;
