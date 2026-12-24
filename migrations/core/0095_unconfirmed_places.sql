-- A place stays held until Stripe says how its checkout ended, or the owner offers it again. Five columns:
-- when Stripe was last asked, what it answered, when the place was offered again, whether the owner did that, and from
-- when owners may be mailed about it. No order, answer or payment changes.
ALTER TABLE checkout_attempts ADD COLUMN asked_at TEXT;
ALTER TABLE checkout_attempts ADD COLUMN answer TEXT CHECK(answer IN ('paid','bank','free'));
ALTER TABLE checkout_attempts ADD COLUMN offered_at TEXT;
ALTER TABLE checkout_attempts ADD COLUMN offered_by_owner INTEGER NOT NULL DEFAULT 0 CHECK(offered_by_owner IN (0,1));
ALTER TABLE checkout_attempts ADD COLUMN alert_after TEXT;

-- Until now such a place was free again after three days, or 14 days for a bank payment. Those places stay free, so
-- the count of every form is the same after this change. The owner did not offer them, so offered_by_owner stays 0.
UPDATE checkout_attempts SET offered_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
  WHERE ended_at IS NULL AND EXISTS (SELECT 1 FROM response_payments p
    WHERE p.response_id=checkout_attempts.response_id AND p.attempt=checkout_attempts.attempt
      AND (p.state='processing' AND p.state_changed_at<=strftime('%Y-%m-%dT%H:%M:%fZ','now','-14 days')
        OR p.state IN ('pending','failed') AND p.payment_intent_id IS NULL AND checkout_attempts.session_id IS NOT NULL
          AND checkout_attempts.started_at<=strftime('%Y-%m-%dT%H:%M:%fZ','now','-3 days')));

-- Orders that already wait for Stripe are listed at once. The first email about them comes a day later at the earliest.
UPDATE checkout_attempts SET alert_after=strftime('%Y-%m-%dT%H:%M:%fZ','now','+1 day')
  WHERE ended_at IS NULL AND offered_at IS NULL AND session_id IS NOT NULL AND started_at<=strftime('%Y-%m-%dT%H:%M:%fZ','now','-95 minutes')
    AND EXISTS (SELECT 1 FROM response_payments p WHERE p.response_id=checkout_attempts.response_id AND p.attempt=checkout_attempts.attempt
      AND p.state IN ('pending','failed','processing'));
