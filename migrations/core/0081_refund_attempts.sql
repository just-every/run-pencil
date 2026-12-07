-- Historical totals predate refund identities. other_refunded holds the part of a payment's refunded amount
-- that Pencil booked from a total alone, before it had seen which refunds made it up.
ALTER TABLE response_payments ADD COLUMN other_refunded INTEGER NOT NULL DEFAULT 0 CHECK(other_refunded >= 0);
UPDATE response_payments SET other_refunded = refunded_amount WHERE refunded_amount > 0;

CREATE TABLE payment_refund_attempts (
  id TEXT PRIMARY KEY NOT NULL,
  response_id TEXT NOT NULL REFERENCES response_payments(response_id) ON DELETE CASCADE,
  amount INTEGER NOT NULL CHECK(amount > 0),
  stripe_id TEXT UNIQUE,
  status TEXT NOT NULL CHECK(status IN ('pending','succeeded','failed','canceled')),
  -- Unix seconds when Pencil reserved the amount, immediately before the request first left for Stripe.
  created_at INTEGER NOT NULL CHECK(created_at > 0),
  -- Unix seconds when Pencil last sent this request to Stripe. Only one send per attempt is in flight at a time.
  sent_at INTEGER NOT NULL CHECK(sent_at > 0)
);
CREATE INDEX refund_attempts_payment ON payment_refund_attempts(response_id);
CREATE UNIQUE INDEX refund_attempts_pending ON payment_refund_attempts(response_id) WHERE status = 'pending';

-- A refund Stripe has shown for the payment that no request above made: from the Stripe Dashboard, from Pencil
-- 0.7.3, or by Stripe itself. Each counts toward the payment's total while its own status is succeeded.
CREATE TABLE payment_other_refunds (
  stripe_id TEXT PRIMARY KEY NOT NULL,
  response_id TEXT NOT NULL REFERENCES response_payments(response_id) ON DELETE CASCADE,
  amount INTEGER NOT NULL CHECK(amount > 0),
  status TEXT NOT NULL CHECK(status IN ('pending','succeeded','failed','canceled'))
);
CREATE INDEX other_refunds_payment ON payment_other_refunds(response_id);

-- Preserve the key the old implementation actually sent to Stripe. Nothing records when that request left,
-- so the row carries the migration time and the request is never sent again. It stays reserved until Stripe's
-- creation event for a refund names this key.
INSERT INTO payment_refund_attempts(id,response_id,amount,status,created_at,sent_at)
  SELECT 'pencil-refund:' || response_id || ':' || (refunded_amount + refund_requested),
         response_id,refund_requested,'pending',CAST(strftime('%s','now') AS INTEGER),CAST(strftime('%s','now') AS INTEGER)
  FROM response_payments WHERE refund_requested > 0;
