-- Reuse the indexed report clock, with a separate namespace for payment
-- eligibility. Ordinary text, ledger and export cursors still use the flow ID.
-- Check both scopes even for rows on the far side of the page boundary.
CREATE VIEW reporting_context_changes AS
SELECT c.workspace_id, v.id AS revision_id, c.eligible_at, c.generation
FROM flow_revisions v JOIN reporting_changes c
  ON c.flow_id IN (v.flow_id, 'context:' || v.id);

-- Like 0020, coalesce changes at the original response cutoff. The write
-- view stores nothing. No answer, response ID or payment evidence is copied.
CREATE VIEW reporting_context_invalidation AS
SELECT id AS response_id FROM responses WHERE 0;

CREATE TRIGGER reporting_context_invalidate INSTEAD OF INSERT ON reporting_context_invalidation
BEGIN
  UPDATE reporting_generations SET generation=generation+1
    WHERE workspace_id=(SELECT workspace_id FROM responses WHERE id=NEW.response_id);
  INSERT INTO reporting_changes(workspace_id, flow_id, eligible_at, generation)
    SELECT r.workspace_id, 'context:' || r.revision_id, max(r.completed_at,r.released_at), g.generation
    FROM responses r JOIN reporting_generations g ON g.workspace_id=r.workspace_id
    WHERE r.id=NEW.response_id AND r.state='released' AND r.released_at IS NOT NULL
      AND r.source!='imported' AND r.is_test=0
    ON CONFLICT(workspace_id,flow_id,eligible_at) DO UPDATE SET generation=excluded.generation;
END;

-- No payment and paid are eligible. Only entering or leaving the excluded
-- set matters, including attaching or removing a non-paid payment record.
CREATE TRIGGER reporting_payment_insert AFTER INSERT ON response_payments
WHEN NEW.state!='paid'
BEGIN
  INSERT INTO reporting_context_invalidation VALUES(NEW.response_id);
END;

CREATE TRIGGER reporting_payment_delete AFTER DELETE ON response_payments
WHEN OLD.state!='paid'
BEGIN
  INSERT INTO reporting_context_invalidation VALUES(OLD.response_id);
END;

CREATE TRIGGER reporting_payment_update AFTER UPDATE OF state,response_id ON response_payments
WHEN (OLD.state='paid')!=(NEW.state='paid') OR OLD.response_id!=NEW.response_id
BEGIN
  INSERT INTO reporting_context_invalidation
    SELECT OLD.response_id WHERE OLD.state!='paid'
    UNION SELECT NEW.response_id WHERE NEW.state!='paid';
END;
