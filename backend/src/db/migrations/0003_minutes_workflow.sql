-- Phase 2: minutes workflow tables around the spec's meeting_minutes_pipeline and minute_source_files.

CREATE TABLE meetings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  meeting_ref VARCHAR(40) UNIQUE NOT NULL,
  committee_code VARCHAR(10) NOT NULL REFERENCES committees(code),
  title TEXT NOT NULL,
  meeting_date DATE NOT NULL,
  created_by UUID NOT NULL REFERENCES members(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- What the AI produced, kept apart from the human-edited text so the Fidelity Guard has a baseline.
CREATE TABLE minute_generated (
  pipeline_id UUID PRIMARY KEY REFERENCES meeting_minutes_pipeline(id) ON DELETE CASCADE,
  detailed_text TEXT NOT NULL,
  decisions_json JSONB NOT NULL DEFAULT '[]',
  provider VARCHAR(30) NOT NULL,
  generated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE fidelity_flags (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  pipeline_id UUID NOT NULL REFERENCES meeting_minutes_pipeline(id) ON DELETE CASCADE,
  category VARCHAR(12) NOT NULL CHECK (category IN ('number', 'status', 'name')),
  original_text TEXT,
  edited_text TEXT NOT NULL,
  detail TEXT NOT NULL,
  resolution VARCHAR(10) CHECK (resolution IN ('reverted', 'justified')),
  justification TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resolved_at TIMESTAMPTZ,
  resolved_by UUID REFERENCES members(id)
);

-- Frozen copy of each approved version (v1.0, v1.1, ...). Never updated.
CREATE TABLE minute_versions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  pipeline_id UUID NOT NULL REFERENCES meeting_minutes_pipeline(id) ON DELETE CASCADE,
  version_number VARCHAR(10) NOT NULL,
  detailed_minute_text TEXT NOT NULL,
  summary_minute_text TEXT NOT NULL,
  fidelity_check_status VARCHAR(30),
  committee_override_justification TEXT,
  locked_by UUID NOT NULL REFERENCES members(id),
  locked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reopen_reason TEXT,
  UNIQUE (pipeline_id, version_number)
);

CREATE OR REPLACE FUNCTION minute_versions_immutable() RETURNS trigger AS $$
BEGIN RAISE EXCEPTION 'minute_versions is append-only'; END $$ LANGUAGE plpgsql;
CREATE TRIGGER minute_versions_no_change BEFORE UPDATE OR DELETE ON minute_versions
  FOR EACH ROW EXECUTE FUNCTION minute_versions_immutable();

CREATE TABLE minute_comments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  pipeline_id UUID NOT NULL REFERENCES meeting_minutes_pipeline(id) ON DELETE CASCADE,
  author_id UUID NOT NULL REFERENCES members(id),
  body TEXT NOT NULL,
  version_number VARCHAR(10) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE minute_reopen_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  pipeline_id UUID NOT NULL REFERENCES meeting_minutes_pipeline(id) ON DELETE CASCADE,
  requested_by UUID NOT NULL REFERENCES members(id),
  reason TEXT NOT NULL,
  status VARCHAR(10) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  sla_due_at TIMESTAMPTZ NOT NULL,
  decided_by UUID REFERENCES members(id),
  decided_at TIMESTAMPTZ,
  decision_note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE ai_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  pipeline_id UUID REFERENCES meeting_minutes_pipeline(id) ON DELETE CASCADE,
  agent SMALLINT NOT NULL CHECK (agent BETWEEN 1 AND 6),
  provider VARCHAR(30) NOT NULL,
  status VARCHAR(10) NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'done', 'failed')),
  error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at TIMESTAMPTZ
);

CREATE INDEX idx_pipeline_status ON meeting_minutes_pipeline(approval_status, sla_due_at);
CREATE INDEX idx_flags_pipeline ON fidelity_flags(pipeline_id);
CREATE INDEX idx_source_delete ON minute_source_files(auto_delete_at) WHERE auto_delete_at IS NOT NULL;
