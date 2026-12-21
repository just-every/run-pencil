-- Recorded money by UTC day or month for one publication. Seek the ledger by
-- time and movement ID, and find a response's movements without a scan.
CREATE INDEX payment_movements_order ON payment_movements(occurred_at, id);
CREATE INDEX payment_movements_response ON payment_movements(response_id);

-- Anonymous change marks by publication and UTC day let a continued read refuse
-- late, removed or reclassified movements. '' marks every day of a revision.
-- No amount, response, order or provider identity is copied. The clock starts
-- with the first change, so a new store stays empty. A restored clock has an
-- empty epoch, which ends every continuation sealed before the restore.
CREATE TABLE payment_period_clock (
 singleton INTEGER PRIMARY KEY CHECK(singleton = 1), generation INTEGER NOT NULL, epoch TEXT NOT NULL
);
CREATE TABLE payment_period_changes (
 revision_id TEXT NOT NULL, day TEXT NOT NULL, generation INTEGER NOT NULL, PRIMARY KEY(revision_id, day)
);

-- The write view stores nothing. An empty day marks each day the response
-- has a movement on.
CREATE VIEW payment_period_touch AS SELECT id AS response_id, '' AS day FROM responses WHERE 0;
CREATE TRIGGER payment_period_touched INSTEAD OF INSERT ON payment_period_touch
BEGIN
  INSERT INTO payment_period_clock(singleton, generation, epoch) VALUES (1, 1, lower(hex(randomblob(16))))
    ON CONFLICT(singleton) DO UPDATE SET generation = generation + 1;
  INSERT INTO payment_period_changes(revision_id, day, generation)
    SELECT r.revision_id, d.day, c.generation FROM responses r JOIN payment_period_clock c
      JOIN (SELECT NEW.day AS day WHERE NEW.day != ''
        UNION SELECT substr(m.occurred_at, 1, 10) FROM payment_movements m
          WHERE m.response_id = NEW.response_id AND NEW.day = '') d
    WHERE r.id = NEW.response_id
    ON CONFLICT(revision_id, day) DO UPDATE SET generation = excluded.generation;
END;

CREATE TRIGGER payment_period_movement_insert AFTER INSERT ON payment_movements
BEGIN
  INSERT INTO payment_period_touch VALUES (NEW.response_id, substr(NEW.occurred_at, 1, 10));
END;
-- Erasure deletes movements before its response, so the revision is still known.
CREATE TRIGGER payment_period_movement_delete AFTER DELETE ON payment_movements
BEGIN
  INSERT INTO payment_period_touch VALUES (OLD.response_id, substr(OLD.occurred_at, 1, 10));
END;
CREATE TRIGGER payment_period_movement_update AFTER UPDATE ON payment_movements
BEGIN
  INSERT INTO payment_period_touch VALUES (OLD.response_id, substr(OLD.occurred_at, 1, 10));
  INSERT INTO payment_period_touch VALUES (NEW.response_id, substr(NEW.occurred_at, 1, 10));
END;

CREATE TRIGGER payment_period_response_update AFTER UPDATE OF state, released_at, is_test, source, revision_id, flow_id, workspace_id ON responses
WHEN (OLD.state IS NOT NEW.state OR OLD.released_at IS NOT NEW.released_at OR OLD.is_test IS NOT NEW.is_test
  OR OLD.source IS NOT NEW.source OR OLD.revision_id IS NOT NEW.revision_id OR OLD.flow_id IS NOT NEW.flow_id
  OR OLD.workspace_id IS NOT NEW.workspace_id) AND EXISTS (SELECT 1 FROM payment_movements WHERE response_id = NEW.id)
BEGIN
  INSERT INTO payment_period_touch VALUES (NEW.id, '');
  INSERT INTO payment_period_changes(revision_id, day, generation)
    SELECT OLD.revision_id, '', generation FROM payment_period_clock WHERE OLD.revision_id IS NOT NEW.revision_id
    ON CONFLICT(revision_id, day) DO UPDATE SET generation = excluded.generation;
END;

-- Mode and order date come from the payment. Refund outcomes classify reversals.
CREATE TRIGGER payment_period_payment_update AFTER UPDATE OF livemode, response_id, created_at ON response_payments
WHEN OLD.livemode IS NOT NEW.livemode OR OLD.response_id IS NOT NEW.response_id OR OLD.created_at IS NOT NEW.created_at
BEGIN
  INSERT INTO payment_period_touch VALUES (OLD.response_id, '');
  INSERT INTO payment_period_touch SELECT NEW.response_id, '' WHERE NEW.response_id IS NOT OLD.response_id;
END;
CREATE TRIGGER payment_period_payment_insert AFTER INSERT ON response_payments
BEGIN
  INSERT INTO payment_period_touch VALUES (NEW.response_id, '');
END;
CREATE TRIGGER payment_period_payment_delete AFTER DELETE ON response_payments
BEGIN
  INSERT INTO payment_period_touch VALUES (OLD.response_id, '');
END;
CREATE TRIGGER payment_period_refund_attempt AFTER UPDATE OF status ON payment_refund_attempts
WHEN OLD.status IS NOT NEW.status
BEGIN
  INSERT INTO payment_period_touch VALUES (NEW.response_id, '');
END;
CREATE TRIGGER payment_period_other_refund_insert AFTER INSERT ON payment_other_refunds
BEGIN
  INSERT INTO payment_period_touch VALUES (NEW.response_id, '');
END;
CREATE TRIGGER payment_period_other_refund_update AFTER UPDATE OF status ON payment_other_refunds
WHEN OLD.status IS NOT NEW.status
BEGIN
  INSERT INTO payment_period_touch VALUES (NEW.response_id, '');
END;
CREATE TRIGGER payment_period_other_refund_delete AFTER DELETE ON payment_other_refunds
BEGIN
  INSERT INTO payment_period_touch VALUES (OLD.response_id, '');
END;
