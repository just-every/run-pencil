CREATE TABLE response_attachments (
  id TEXT PRIMARY KEY NOT NULL,
  response_id TEXT NOT NULL REFERENCES responses(id) ON DELETE CASCADE,
  step_id TEXT NOT NULL,
  object_key TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  mime TEXT NOT NULL CHECK(mime IN ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')),
  size_bytes INTEGER NOT NULL CHECK(size_bytes > 0)
);
CREATE INDEX response_attachments_response ON response_attachments(response_id);

-- The journal protects staged writes and records committed erasures until R2 confirms them.
CREATE TABLE response_attachment_cleanup (
  object_key TEXT PRIMARY KEY NOT NULL,
  workspace_id TEXT NOT NULL,
  response_id TEXT NOT NULL,
  ready_at TEXT NOT NULL,
  erased INTEGER NOT NULL CHECK(erased IN (0, 1))
);
CREATE INDEX response_attachment_cleanup_ready ON response_attachment_cleanup(ready_at);
CREATE INDEX response_attachment_cleanup_response ON response_attachment_cleanup(workspace_id, response_id);

CREATE TRIGGER response_attachments_erasure BEFORE DELETE ON responses BEGIN
  INSERT INTO response_attachment_cleanup (object_key, workspace_id, response_id, ready_at, erased)
  SELECT object_key, OLD.workspace_id, OLD.id, strftime('%Y-%m-%dT%H:%M:%fZ','now'), 1
  FROM response_attachments WHERE response_id=OLD.id;
END;
