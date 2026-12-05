CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE committees (
  code VARCHAR(10) PRIMARY KEY,
  name_ar TEXT NOT NULL,
  status VARCHAR(12) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended'))
);

CREATE TABLE members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  username VARCHAR(40) UNIQUE NOT NULL,
  full_name_ar TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  must_change_password BOOLEAN NOT NULL DEFAULT TRUE,
  totp_secret_enc TEXT,
  totp_enrolled_at TIMESTAMPTZ,
  status VARCHAR(10) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'frozen')),
  frozen_at TIMESTAMPTZ,
  frozen_reason TEXT,
  handed_over_to UUID REFERENCES members(id),
  failed_logins INTEGER NOT NULL DEFAULT 0,
  locked_until TIMESTAMPTZ,
  created_by UUID REFERENCES members(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE committee_memberships (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id UUID NOT NULL REFERENCES members(id),
  committee_code VARCHAR(10) NOT NULL REFERENCES committees(code),
  role VARCHAR(30) NOT NULL CHECK (role IN ('member','liaison','coordinator','deputy_coordinator','secretary','secretary_assistant')),
  valid_from TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  valid_to TIMESTAMPTZ,
  UNIQUE (member_id, committee_code, role)
);

CREATE TABLE permission_keys (
  key SMALLINT PRIMARY KEY CHECK (key BETWEEN 1 AND 15),
  code VARCHAR(40) NOT NULL UNIQUE,
  name_ar TEXT NOT NULL,
  conditional BOOLEAN NOT NULL DEFAULT FALSE
);

-- Spec table 3 (plus uniqueness per member and key, and FK to the key catalogue)
CREATE TABLE member_permissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id UUID NOT NULL REFERENCES members(id),
  permission_key SMALLINT NOT NULL REFERENCES permission_keys(key) CHECK (permission_key BETWEEN 1 AND 15),
  is_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  duration_mode VARCHAR(15) NOT NULL DEFAULT 'permanent' CHECK (duration_mode IN ('permanent', 'temporary')),
  expires_at TIMESTAMPTZ,
  granted_by UUID REFERENCES members(id),
  review_interval VARCHAR(5) DEFAULT '1m' CHECK (review_interval IN ('2w', '1m', '3m', '6m')),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE (member_id, permission_key)
);

CREATE TABLE permission_reviews (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  member_permission_id UUID NOT NULL REFERENCES member_permissions(id),
  reviewed_by UUID NOT NULL REFERENCES members(id),
  outcome VARCHAR(10) NOT NULL CHECK (outcome IN ('keep', 'revoke')),
  reviewed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE view_as_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  secretariat_member_id UUID NOT NULL REFERENCES members(id),
  mode VARCHAR(5) NOT NULL CHECK (mode IN ('role', 'user')),
  target_member_id UUID REFERENCES members(id),
  target_role VARCHAR(30),
  reason TEXT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ended_at TIMESTAMPTZ
);

CREATE TABLE sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id UUID NOT NULL REFERENCES members(id),
  token_hash TEXT UNIQUE NOT NULL,
  stage VARCHAR(12) NOT NULL CHECK (stage IN ('password_ok', 'enroll_2fa', 'active')),
  view_as_id UUID REFERENCES view_as_sessions(id),
  ip TEXT,
  user_agent TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ
);

CREATE TABLE recovery_codes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id UUID NOT NULL REFERENCES members(id),
  code_hash TEXT NOT NULL,
  used_at TIMESTAMPTZ
);

-- Spec table 4: append-only audit log, with a tamper-evident hash chain (plan addition)
CREATE TABLE audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  seq BIGSERIAL UNIQUE,
  actor_id UUID NOT NULL REFERENCES members(id),
  action_type VARCHAR(60) NOT NULL,
  target_entity VARCHAR(60),
  details_json JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  prev_hash TEXT,
  row_hash TEXT
);

CREATE OR REPLACE FUNCTION audit_logs_chain() RETURNS trigger AS $$
DECLARE last_hash TEXT;
BEGIN
  PERFORM pg_advisory_xact_lock(7001);
  SELECT row_hash INTO last_hash FROM audit_logs ORDER BY seq DESC LIMIT 1;
  NEW.prev_hash := COALESCE(last_hash, 'GENESIS');
  NEW.row_hash := encode(digest(
    NEW.prev_hash || '|' || NEW.seq::text || '|' || NEW.id::text || '|' || NEW.actor_id::text || '|' ||
    NEW.action_type || '|' || COALESCE(NEW.target_entity, '') || '|' || NEW.details_json::text || '|' ||
    extract(epoch FROM NEW.created_at)::text, 'sha256'), 'hex');
  RETURN NEW;
END $$ LANGUAGE plpgsql;

CREATE TRIGGER audit_logs_chain_trg BEFORE INSERT ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION audit_logs_chain();

CREATE OR REPLACE FUNCTION audit_logs_immutable() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is append-only';
END $$ LANGUAGE plpgsql;

CREATE TRIGGER audit_logs_no_update BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION audit_logs_immutable();
CREATE TRIGGER audit_logs_no_truncate BEFORE TRUNCATE ON audit_logs
  FOR EACH STATEMENT EXECUTE FUNCTION audit_logs_immutable();
REVOKE UPDATE, DELETE, TRUNCATE ON audit_logs FROM PUBLIC;

-- Spec table 1
CREATE TABLE meeting_minutes_pipeline (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  meeting_ref VARCHAR(40) UNIQUE NOT NULL,
  entity_code VARCHAR(10) NOT NULL REFERENCES committees(code),
  wizard_step SMALLINT NOT NULL DEFAULT 1 CHECK (wizard_step BETWEEN 1 AND 4),
  raw_transcript TEXT,
  purified_transcript TEXT,
  transcript_locked BOOLEAN NOT NULL DEFAULT FALSE,
  transcript_locked_at TIMESTAMPTZ,
  transcript_locked_by UUID REFERENCES members(id),
  detailed_minute_text TEXT,
  fidelity_check_status VARCHAR(30) DEFAULT 'pending'
    CHECK (fidelity_check_status IN ('pending','passed_stylistic','flagged_contradiction','justified_for_secretariat')),
  fidelity_mismatch_details TEXT,
  committee_override_justification TEXT,
  summary_minute_text TEXT,
  summary_synced_at TIMESTAMPTZ,
  version_number VARCHAR(10) NOT NULL DEFAULT 'v1.0',
  approval_status VARCHAR(30) NOT NULL DEFAULT 'draft'
    CHECK (approval_status IN ('draft','submitted_to_secretariat','returned_word_comments','locked_published')),
  sla_due_at TIMESTAMPTZ,
  locked_by_secretariat UUID REFERENCES members(id),
  locked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Spec table 2
CREATE TABLE minute_source_files (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  pipeline_id UUID NOT NULL REFERENCES meeting_minutes_pipeline(id) ON DELETE CASCADE,
  pane_type VARCHAR(15) NOT NULL CHECK (pane_type IN ('audio_pane', 'doc_text_pane')),
  original_filename TEXT NOT NULL,
  file_category VARCHAR(30) NOT NULL
    CHECK (file_category IN ('video_audio_extracted','audio_normalized','pdf_text','pdf_scanned_ocr','docx','raw_text')),
  video_track_stripped BOOLEAN DEFAULT FALSE,
  audio_normalized_16khz BOOLEAN DEFAULT FALSE,
  storage_bucket_path TEXT NOT NULL,
  auto_delete_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_sessions_member ON sessions(member_id);
CREATE INDEX idx_memberships_member ON committee_memberships(member_id);
CREATE INDEX idx_audit_actor ON audit_logs(actor_id, seq DESC);
CREATE INDEX idx_audit_created ON audit_logs(created_at DESC);
