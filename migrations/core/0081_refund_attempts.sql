-- Historical totals predate per-request refund identities.
ALTER TABLE response_payments ADD COLUMN other_refunded INTEGER NOT NULL DEFAULT 0 CHECK(other_refunded >= 0);
UPDATE response_payments SET other_refunded = refunded_amount WHERE refunded_amount > 0;

CREATE TABLE payment_refund_attempts (
  id TEXT PRIMARY KEY NOT NULL,
  response_id TEXT NOT NULL REFERENCES response_payments(response_id) ON DELETE CASCADE,
  amount INTEGER NOT NULL CHECK(amount > 0),
  stripe_id TEXT UNIQUE,
  status TEXT NOT NULL CHECK(status IN ('pending','succeeded','failed','canceled')),
  -- Unix seconds when Pencil reserved the amount, immediately before the request left for Stripe.
  created_at INTEGER NOT NULL CHECK(created_at > 0)
);
CREATE INDEX refund_attempts_payment ON payment_refund_attempts(response_id);
CREATE UNIQUE INDEX refund_attempts_pending ON payment_refund_attempts(response_id) WHERE status = 'pending';

-- Preserve the key the old implementation actually sent to Stripe. That request left before this
-- migration ran, so the migration time is the latest moment it can have started.
INSERT INTO payment_refund_attempts(id,response_id,amount,status,created_at)
  SELECT 'pencil-refund:' || response_id || ':' || (refunded_amount + refund_requested),
         response_id,refund_requested,'pending',CAST(strftime('%s','now') AS INTEGER)
  FROM response_payments WHERE refund_requested > 0;
