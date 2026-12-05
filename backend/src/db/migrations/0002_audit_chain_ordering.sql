-- The chain must follow the order rows are actually written. The sequence number used to be assigned
-- before the lock was taken, so two concurrent writers could chain out of order. Assign it under the lock.
CREATE OR REPLACE FUNCTION audit_logs_chain() RETURNS trigger AS $$
DECLARE last_hash TEXT;
BEGIN
  PERFORM pg_advisory_xact_lock(7001);
  NEW.seq := nextval(pg_get_serial_sequence('audit_logs', 'seq'));
  SELECT row_hash INTO last_hash FROM audit_logs ORDER BY seq DESC LIMIT 1;
  NEW.prev_hash := COALESCE(last_hash, 'GENESIS');
  NEW.row_hash := encode(digest(
    NEW.prev_hash || '|' || NEW.seq::text || '|' || NEW.id::text || '|' || NEW.actor_id::text || '|' ||
    NEW.action_type || '|' || COALESCE(NEW.target_entity, '') || '|' || NEW.details_json::text || '|' ||
    extract(epoch FROM NEW.created_at)::text, 'sha256'), 'hex');
  RETURN NEW;
END $$ LANGUAGE plpgsql;
