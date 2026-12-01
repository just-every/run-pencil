-- Custody follows the immutable answer version, including export, restore and response erasure.
CREATE TABLE response_signatures (
  response_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  step_id TEXT NOT NULL,
  signer_email TEXT NOT NULL,
  evidence_json TEXT NOT NULL CHECK(json_valid(evidence_json)),
  PRIMARY KEY(response_id, version, step_id),
  FOREIGN KEY(response_id, version) REFERENCES response_versions(response_id, number) ON DELETE CASCADE
);
CREATE INDEX response_signatures_signer ON response_signatures(signer_email, response_id);
CREATE TRIGGER response_signatures_immutable BEFORE UPDATE ON response_signatures BEGIN
  SELECT RAISE(ABORT, 'SIGNATURE_IMMUTABLE');
END;
