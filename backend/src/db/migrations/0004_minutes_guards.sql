ALTER TABLE minute_source_files ADD COLUMN deleted_at TIMESTAMPTZ;

-- A locked transcript is an immutable reference, and an approved minute cannot change text until it is reopened.
CREATE OR REPLACE FUNCTION pipeline_guard() RETURNS trigger AS $$
BEGIN
  IF OLD.transcript_locked AND (
       NEW.raw_transcript IS DISTINCT FROM OLD.raw_transcript OR
       NEW.purified_transcript IS DISTINCT FROM OLD.purified_transcript OR
       NEW.transcript_locked = FALSE) THEN
    RAISE EXCEPTION 'transcript is locked and immutable';
  END IF;
  IF OLD.approval_status = 'locked_published' AND NEW.approval_status = 'locked_published' AND (
       NEW.detailed_minute_text IS DISTINCT FROM OLD.detailed_minute_text OR
       NEW.summary_minute_text IS DISTINCT FROM OLD.summary_minute_text) THEN
    RAISE EXCEPTION 'approved minute is locked; reopen it to change it';
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;

CREATE TRIGGER pipeline_guard_trg BEFORE UPDATE ON meeting_minutes_pipeline
  FOR EACH ROW EXECUTE FUNCTION pipeline_guard();

CREATE OR REPLACE FUNCTION pipeline_no_delete() RETURNS trigger AS $$
BEGIN RAISE EXCEPTION 'minutes are never deleted'; END $$ LANGUAGE plpgsql;
CREATE TRIGGER pipeline_no_delete_trg BEFORE DELETE ON meeting_minutes_pipeline
  FOR EACH ROW EXECUTE FUNCTION pipeline_no_delete();
