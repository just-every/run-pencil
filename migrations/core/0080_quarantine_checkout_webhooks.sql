-- Replacing an unpaid checkout can place a previously released response in quarantine.
-- A release resumes its original creation delivery and queues one only for newly eligible endpoints.
DROP TRIGGER response_event_released;
CREATE TRIGGER response_event_released AFTER UPDATE OF state ON responses
WHEN OLD.state = 'quarantined' AND NEW.state = 'released' AND NEW.source <> 'imported'
BEGIN
 INSERT INTO response_event_deliveries (id, endpoint_id, event_id, event_type, workspace_id, flow_id, revision_id, response_id, detail, occurred_at, status, attempts, available_at, created_at, updated_at)
 SELECT lower(hex(randomblob(16))), e.id, 'evt_' || lower(hex(randomblob(12))), 'response.created', NEW.workspace_id, NEW.flow_id, NEW.revision_id, NEW.id, NULL,
  strftime('%Y-%m-%dT%H:%M:%fZ','now'), 'pending', 0, strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now')
 FROM response_webhook_endpoints e
 WHERE e.state IN ('active','disabled') AND e.sealed_secret IS NOT NULL AND e.workspace_id = NEW.workspace_id AND (e.flow_id IS NULL OR e.flow_id = NEW.flow_id)
  AND NOT EXISTS (SELECT 1 FROM response_event_deliveries d WHERE d.response_id = NEW.id AND d.endpoint_id = e.id AND d.event_type = 'response.created');
END;
