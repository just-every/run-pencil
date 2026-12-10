ALTER TABLE responses ADD COLUMN is_test INTEGER NOT NULL DEFAULT 0 CHECK(is_test IN (0,1) AND (is_test=0 OR notification_eligible=0));

DROP TRIGGER google_sheet_response_insert;
CREATE TRIGGER google_sheet_response_insert AFTER INSERT ON responses WHEN NEW.state='released' AND NEW.is_test=0
BEGIN
 INSERT OR IGNORE INTO google_sheet_rows(id,link_id,response_id,state,available_at,updated_at)
 SELECT lower(hex(randomblob(16))),id,NEW.id,'pending',NEW.updated_at,NEW.updated_at FROM google_sheet_links WHERE flow_id=NEW.flow_id AND armed=1;
END;

DROP TRIGGER google_sheet_response_release;
CREATE TRIGGER google_sheet_response_release AFTER UPDATE OF state ON responses WHEN NEW.state='released' AND NEW.is_test=0 AND OLD.state<>'released'
BEGIN
 INSERT OR IGNORE INTO google_sheet_rows(id,link_id,response_id,state,available_at,updated_at)
 SELECT lower(hex(randomblob(16))),id,NEW.id,'pending',NEW.updated_at,NEW.updated_at FROM google_sheet_links WHERE flow_id=NEW.flow_id AND armed=1;
END;

DROP TRIGGER response_event_created;
CREATE TRIGGER response_event_created AFTER INSERT ON responses WHEN NEW.state = 'released' AND NEW.source <> 'imported' AND NEW.is_test=0 BEGIN
 INSERT INTO response_event_deliveries (id, endpoint_id, event_id, event_type, workspace_id, flow_id, revision_id, response_id, detail, occurred_at, status, attempts, available_at, created_at, updated_at)
 SELECT lower(hex(randomblob(16))), e.id, 'evt_' || lower(hex(randomblob(12))), 'response.created', NEW.workspace_id, NEW.flow_id, NEW.revision_id, NEW.id, NULL,
  strftime('%Y-%m-%dT%H:%M:%fZ','now'), 'pending', 0, strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now')
 FROM response_webhook_endpoints e WHERE e.state IN ('active','disabled') AND e.sealed_secret IS NOT NULL AND e.workspace_id = NEW.workspace_id AND (e.flow_id IS NULL OR e.flow_id = NEW.flow_id);
END;

DROP TRIGGER response_event_released;
CREATE TRIGGER response_event_released AFTER UPDATE OF state ON responses WHEN OLD.state = 'quarantined' AND NEW.state = 'released' AND NEW.source <> 'imported' AND NEW.is_test=0 BEGIN
 INSERT INTO response_event_deliveries (id, endpoint_id, event_id, event_type, workspace_id, flow_id, revision_id, response_id, detail, occurred_at, status, attempts, available_at, created_at, updated_at)
 SELECT lower(hex(randomblob(16))), e.id, 'evt_' || lower(hex(randomblob(12))), 'response.created', NEW.workspace_id, NEW.flow_id, NEW.revision_id, NEW.id, NULL,
  strftime('%Y-%m-%dT%H:%M:%fZ','now'), 'pending', 0, strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now')
 FROM response_webhook_endpoints e WHERE e.state IN ('active','disabled') AND e.sealed_secret IS NOT NULL AND e.workspace_id = NEW.workspace_id AND (e.flow_id IS NULL OR e.flow_id = NEW.flow_id);
END;

DROP TRIGGER response_event_deleted;
CREATE TRIGGER response_event_deleted AFTER DELETE ON responses WHEN OLD.state = 'released' AND OLD.source <> 'imported' AND OLD.is_test=0 BEGIN
 INSERT INTO response_event_deliveries (id, endpoint_id, event_id, event_type, workspace_id, flow_id, revision_id, response_id, detail, occurred_at, status, attempts, available_at, created_at, updated_at)
 SELECT lower(hex(randomblob(16))), e.id, 'evt_' || lower(hex(randomblob(12))), 'response.deleted', OLD.workspace_id, OLD.flow_id, OLD.revision_id, OLD.id, NULL,
  strftime('%Y-%m-%dT%H:%M:%fZ','now'), 'pending', 0, strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now')
 FROM response_webhook_endpoints e WHERE e.state IN ('active','disabled') AND e.sealed_secret IS NOT NULL AND e.workspace_id = OLD.workspace_id AND (e.flow_id IS NULL OR e.flow_id = OLD.flow_id);
END;

DROP TRIGGER response_event_updated;
CREATE TRIGGER response_event_updated AFTER INSERT ON response_versions WHEN NEW.number>1 BEGIN
 INSERT INTO response_event_deliveries(id,endpoint_id,event_id,event_type,workspace_id,flow_id,revision_id,response_id,occurred_at,status,available_at,created_at,updated_at)
 SELECT lower(hex(randomblob(16))),e.id,'evt_'||lower(hex(randomblob(12))),'response.updated',r.workspace_id,r.flow_id,r.revision_id,r.id,NEW.created_at,'pending',NEW.created_at,NEW.created_at,NEW.created_at
 FROM responses r JOIN response_webhook_endpoints e ON e.workspace_id=r.workspace_id AND (e.flow_id IS NULL OR e.flow_id=r.flow_id) WHERE r.id=NEW.response_id AND r.is_test=0 AND e.state IN('active','disabled') AND e.sealed_secret IS NOT NULL;
END;
