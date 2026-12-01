-- Keep Base's installation-owner authority aligned with Pencil's workspace role.
DROP TRIGGER pencil_import_operator;
CREATE TRIGGER pencil_import_operator AFTER INSERT ON operators BEGIN
  INSERT OR IGNORE INTO oa_operators(id,email,display_name,role,status,version,created_at)
  VALUES(NEW.id,lower(NEW.email),NEW.display_name,iif(NEW.role='owner','owner','member'),
    'active',1,CAST(strftime('%s',NEW.created_at) AS INTEGER)*1000);
  INSERT OR IGNORE INTO operator_auth_links(operator_id,auth_id)
  SELECT NEW.id,id FROM oa_operators WHERE lower(email)=lower(NEW.email);
  INSERT OR IGNORE INTO oa_bootstrap VALUES(1,'pencil-existing-operators',CAST(strftime('%s','now') AS INTEGER)*1000);
END;

CREATE TRIGGER pencil_sync_owner_role AFTER UPDATE OF role ON operators
WHEN EXISTS (SELECT 1 FROM operator_auth_links l JOIN oa_operators a ON a.id=l.auth_id
  WHERE l.operator_id=NEW.id AND (a.role='owner')<>(NEW.role='owner'))
BEGIN
  -- Continue current sessions under the new authority. Base still invalidates
  -- stale sessions, owner-sign-in capabilities and other versioned credentials.
  UPDATE oa_sessions SET operator_version=operator_version+1
  WHERE revoked_at IS NULL AND EXISTS (SELECT 1 FROM operator_auth_links l JOIN oa_operators a ON a.id=l.auth_id
    WHERE l.operator_id=NEW.id AND a.id=oa_sessions.operator_id AND a.version=oa_sessions.operator_version);
  UPDATE oa_operators SET role=iif(NEW.role='owner','owner','member')
  WHERE id=(SELECT auth_id FROM operator_auth_links WHERE operator_id=NEW.id);
END;

-- Preserve pending invitation links across the upgrade when their issuer is
-- still a workspace manager. Newly issued credentials use the native role.
UPDATE oa_tokens SET
  operator_version=operator_version+EXISTS (SELECT 1 FROM operator_auth_links l
    JOIN operators p ON p.id=l.operator_id JOIN oa_operators a ON a.id=l.auth_id
    WHERE a.id=oa_tokens.operator_id AND a.version=oa_tokens.operator_version AND (a.role='owner')<>(p.role='owner')),
  issuer_version=issuer_version+EXISTS (SELECT 1 FROM operator_auth_links l
    JOIN operators p ON p.id=l.operator_id JOIN oa_operators a ON a.id=l.auth_id
    WHERE a.id=oa_tokens.issuer_id AND a.version=oa_tokens.issuer_version AND p.role IN ('owner','admin')
      AND (a.role='owner')<>(p.role='owner'))
WHERE kind='invite' AND consumed_at IS NULL AND revoked_at IS NULL;

-- Promote any fallback owners before retiring redundant native Owner grants.
UPDATE operators SET role=role WHERE role='owner';
UPDATE operators SET role=role WHERE role<>'owner';
