CREATE INDEX response_email_rules_by_revision ON flow_revisions(id)
  WHERE json_array_length(form_settings_json,'$.responseEmails')>0;

CREATE TABLE response_email_subscriptions (
  id TEXT PRIMARY KEY NOT NULL,
  flow_id TEXT NOT NULL REFERENCES flows(id) ON DELETE CASCADE,
  rule_id TEXT NOT NULL,
  email TEXT NOT NULL,
  nonce TEXT,
  confirmed_at TEXT,
  unsubscribed_at TEXT
);
-- A restore redacts capability nonces. Fresh responses can request consent again,
-- while unsubscribed addresses remain suppressed for the same rule.
CREATE UNIQUE INDEX response_email_subscriptions_live
  ON response_email_subscriptions(flow_id, rule_id, email) WHERE nonce IS NOT NULL OR unsubscribed_at IS NOT NULL;
CREATE INDEX response_email_subscriptions_flow ON response_email_subscriptions(flow_id);

CREATE TABLE response_email_evaluations (
  response_id TEXT PRIMARY KEY NOT NULL REFERENCES responses(id) ON DELETE CASCADE
);

CREATE TABLE response_email_deliveries (
  id TEXT PRIMARY KEY NOT NULL,
  subscription_id TEXT NOT NULL REFERENCES response_email_subscriptions(id) ON DELETE CASCADE,
  response_id TEXT REFERENCES responses(id) ON DELETE CASCADE,
  response_updated_at TEXT,
  expires_at TEXT,
  status TEXT NOT NULL CHECK (status IN ('pending','sending','sent','failed','unknown','expired','cancelled')),
  available_at TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  first_attempt_at TEXT,
  last_attempt_at TEXT,
  UNIQUE(response_id, subscription_id)
);
CREATE UNIQUE INDEX response_email_consent_delivery ON response_email_deliveries(subscription_id) WHERE response_id IS NULL;
CREATE INDEX response_email_deliveries_due ON response_email_deliveries(status, available_at, id);
CREATE INDEX response_email_deliveries_subscription ON response_email_deliveries(subscription_id, status);

CREATE TABLE response_email_attempts (
  id TEXT PRIMARY KEY NOT NULL,
  delivery_id TEXT NOT NULL REFERENCES response_email_deliveries(id) ON DELETE CASCADE,
  ordinal INTEGER NOT NULL,
  event TEXT NOT NULL CHECK (event IN ('started','sent','transient','rejected','unknown','cancelled')),
  created_at TEXT NOT NULL,
  UNIQUE(delivery_id, ordinal, event)
);

CREATE TRIGGER response_email_capture_erasure BEFORE DELETE ON response_email_deliveries BEGIN
  DELETE FROM rer_mail_development_outbox WHERE json_extract(message,'$.deliveryId')=OLD.id;
END;
