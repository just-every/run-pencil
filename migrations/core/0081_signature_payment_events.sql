-- Before payment is final, signed versions preserve checkout attempts. Only a claimed
-- respondent edit creates an updated-response delivery.
DROP TRIGGER response_event_updated;
CREATE TRIGGER response_event_updated AFTER INSERT ON response_versions WHEN NEW.number>1 AND EXISTS(
 SELECT 1 FROM response_edit_links l WHERE l.response_id=NEW.response_id AND l.version=NEW.number-1 AND l.used_claim IS NOT NULL
) BEGIN
 INSERT INTO response_event_deliveries(id,endpoint_id,event_id,event_type,workspace_id,flow_id,revision_id,response_id,occurred_at,status,available_at,created_at,updated_at)
 SELECT lower(hex(randomblob(16))),e.id,'evt_'||lower(hex(randomblob(12))),'response.updated',r.workspace_id,r.flow_id,r.revision_id,r.id,NEW.created_at,'pending',NEW.created_at,NEW.created_at,NEW.created_at
 FROM responses r JOIN response_webhook_endpoints e ON e.workspace_id=r.workspace_id AND (e.flow_id IS NULL OR e.flow_id=r.flow_id) WHERE r.id=NEW.response_id AND e.state IN('active','disabled') AND e.sealed_secret IS NOT NULL;
END;

CREATE TRIGGER response_signed_version_immutable BEFORE UPDATE ON response_versions WHEN EXISTS(
 SELECT 1 FROM response_signatures s WHERE s.response_id=OLD.response_id AND s.version=OLD.number
) BEGIN
 SELECT RAISE(ABORT, 'SIGNATURE_IMMUTABLE');
END;
