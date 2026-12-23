-- The owner's signed Open and the owner's switch for imports. Base's 0050 and 0053, applied once.
-- Two tables, two indexes and two triggers. No existing row or column changes, and an earlier Pencil ignores them.
-- Unlike Base's, agent_door_standing_approvals keeps its row number: Pencil's backup reads and restores each table by it.
-- Installation-local, short-lived authorizations, never owner sign-in links.
-- Older erasure plans reject new FK dependents even when empty. Check the
-- owner in the redemption transaction and forget grants on owner deletion.
CREATE TABLE IF NOT EXISTS oa_business_opens (
 id TEXT PRIMARY KEY NOT NULL, token_hash TEXT NOT NULL UNIQUE,
 operator_id TEXT NOT NULL, operator_version INTEGER NOT NULL,
 created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, consumed_at INTEGER,
 issuer_origin TEXT NOT NULL, tool_origin TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS oa_business_opens_operator ON oa_business_opens(operator_id);
CREATE TRIGGER IF NOT EXISTS oa_forget_business_opens AFTER DELETE ON oa_operators
 BEGIN DELETE FROM oa_business_opens WHERE operator_id=OLD.id; END;
-- The owner's lasting yes to one kind of customer send. Only adds: one table, one index, one trigger. Safe to run
-- again and to renumber. A row changes once, when it is taken back.
CREATE TABLE IF NOT EXISTS agent_door_standing_approvals (
  id TEXT PRIMARY KEY NOT NULL,
  business TEXT NOT NULL,
  installation TEXT NOT NULL,
  owner TEXT NOT NULL,
  native_owner TEXT NOT NULL,
  surface TEXT NOT NULL,
  rule TEXT NOT NULL,
  classes TEXT NOT NULL CHECK(json_valid(classes)),
  granted_at TEXT NOT NULL,
  granted_by_approval TEXT NOT NULL,
  revoked_at TEXT,
  revoked_by TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS agent_door_standing_active
  ON agent_door_standing_approvals(business, installation, surface) WHERE revoked_at IS NULL;
CREATE TRIGGER IF NOT EXISTS agent_door_standing_revoke_only
  BEFORE UPDATE ON agent_door_standing_approvals
  WHEN OLD.revoked_at IS NOT NULL OR NEW.revoked_at IS NULL OR NEW.revoked_by IS NULL
    OR NEW.id IS NOT OLD.id OR NEW.business IS NOT OLD.business OR NEW.installation IS NOT OLD.installation
    OR NEW.owner IS NOT OLD.owner OR NEW.native_owner IS NOT OLD.native_owner OR NEW.surface IS NOT OLD.surface
    OR NEW.rule IS NOT OLD.rule OR NEW.classes IS NOT OLD.classes OR NEW.granted_at IS NOT OLD.granted_at
    OR NEW.granted_by_approval IS NOT OLD.granted_by_approval
  BEGIN SELECT RAISE(ABORT,'standing_approval_immutable'); END;
