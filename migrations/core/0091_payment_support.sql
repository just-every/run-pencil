-- A reference belongs to an attempt, never to the mutable payment or its buyer.
-- Only attach a reference to retained, matching history. No fabricated attempts,
-- sessions, create windows, prices or unpaid ends.
ALTER TABLE checkout_attempts ADD COLUMN support_code TEXT;
ALTER TABLE checkout_attempts ADD COLUMN quoted_amount INTEGER;
ALTER TABLE checkout_attempts ADD COLUMN offer_mode TEXT;
ALTER TABLE checkout_attempts ADD COLUMN end_state TEXT CHECK(end_state IN ('cancelled','expired'));
ALTER TABLE checkout_attempts ADD COLUMN replaced_at TEXT;
CREATE UNIQUE INDEX checkout_support_code ON checkout_attempts(support_code);

UPDATE checkout_attempts AS a SET
  support_code='PC-' || hex(randomblob(16)),
  quoted_amount=p.amount,
  offer_mode=coalesce(json_extract(p.checkout_settings_json,'$.mode'),'one_time'),
  end_state=CASE WHEN a.ended_at IS NOT NULL AND p.state IN ('cancelled','expired') THEN p.state END
FROM response_payments p
WHERE p.response_id=a.response_id AND p.attempt=a.attempt AND p.livemode=a.livemode
  AND p.checkout_session_id IS a.session_id AND (a.session_id IS NOT NULL OR a.started_at IS NOT NULL);

-- Keep the verified end when the one current payment is replaced or removed.
CREATE TRIGGER checkout_support_end AFTER UPDATE OF ended_at ON checkout_attempts
WHEN NEW.ended_at IS NOT NULL AND OLD.ended_at IS NULL
BEGIN
  UPDATE checkout_attempts SET end_state=(
    SELECT state FROM response_payments WHERE response_id=NEW.response_id AND attempt=NEW.attempt
      AND checkout_session_id=NEW.session_id AND state IN ('cancelled','expired'))
    WHERE response_id=NEW.response_id AND attempt=NEW.attempt;
END;

-- An older unchanged event lacks session and amount evidence. Fence an
-- unpaid replacement pending review, without calling it a capture.
CREATE INDEX payment_unresolved_events ON payment_events(response_id)
  WHERE outcome='unchanged' AND type IN ('checkout.session.completed','checkout.session.async_payment_succeeded');
CREATE INDEX payment_attempt_conflicts ON checkout_attempts(response_id,attempt) WHERE conflict_session_id IS NOT NULL;

-- The door retains exact read arguments for private human decisions. Erase
-- the linkage with its attempt. The audit, decision and request digest stay.
CREATE INDEX payment_support_approvals ON agent_door_approvals(json_extract(saved,'$.args.supportCode'))
  WHERE json_extract(saved,'$.tool')='pencil.flows.payment_attempt';
CREATE INDEX payment_support_reviews ON agent_door_reviews(json_extract(saved,'$.summary.arguments.supportCode'))
  WHERE json_extract(saved,'$.tool')='pencil.flows.payment_attempt';
CREATE TRIGGER erase_payment_support AFTER DELETE ON checkout_attempts
WHEN OLD.support_code IS NOT NULL
BEGIN
  UPDATE agent_door_approvals SET saved=json_remove(saved,'$.args.supportCode','$.summary.arguments.supportCode')
    WHERE json_extract(saved,'$.tool')='pencil.flows.payment_attempt' AND json_extract(saved,'$.args.supportCode')=OLD.support_code;
  UPDATE agent_door_reviews SET saved=json_remove(saved,'$.summary.arguments.supportCode')
    WHERE json_extract(saved,'$.tool')='pencil.flows.payment_attempt' AND json_extract(saved,'$.summary.arguments.supportCode')=OLD.support_code;
END;
