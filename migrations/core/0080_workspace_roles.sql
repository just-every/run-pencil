ALTER TABLE operators ADD COLUMN role TEXT NOT NULL DEFAULT 'admin'
  CHECK (role IN ('owner', 'admin', 'editor', 'analyst', 'viewer'));

-- Existing peers keep day-to-day management. Retain the setup owner or,
-- for workspaces without one, the first active operator.
UPDATE operators SET role = 'owner'
WHERE id IN (
  SELECT (
    SELECT p.id FROM operators p
    JOIN operator_auth_links l ON l.operator_id = p.id
    JOIN oa_operators a ON a.id = l.auth_id AND a.status = 'active'
    WHERE p.workspace_id = w.id
    ORDER BY p.is_setup_operator DESC, p.created_at, p.id LIMIT 1
  ) FROM workspaces w
);

CREATE INDEX operators_workspace_role ON operators(workspace_id, role);
