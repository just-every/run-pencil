CREATE TRIGGER submission_work_mail_erased BEFORE DELETE ON submission_work_mail
BEGIN
 DELETE FROM rer_mail_development_outbox WHERE json_extract(message,'$.deliveryId')=OLD.id;
END;
