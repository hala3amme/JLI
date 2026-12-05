-- Phase 4: plan versus reality, reports with corrections, meeting quality, sovereign exports.

CREATE TABLE milestones (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  committee_code VARCHAR(10) NOT NULL REFERENCES committees(code),
  title TEXT NOT NULL,
  level VARCHAR(10) NOT NULL CHECK (level IN ('weekly', 'biweekly', 'monthly', 'quarterly')),
  planned_date DATE NOT NULL,
  actual_date DATE,
  decision_id UUID REFERENCES decisions(id),
  parent_id UUID REFERENCES milestones(id),
  created_by UUID NOT NULL REFERENCES members(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE tasks ADD COLUMN milestone_id UUID REFERENCES milestones(id);

CREATE TABLE reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  type VARCHAR(12) NOT NULL CHECK (type IN ('weekly', 'biweekly', 'monthly')),
  period_start DATE NOT NULL,
  period_end DATE NOT NULL,
  status VARCHAR(10) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
  include_shadow BOOLEAN NOT NULL DEFAULT FALSE,
  content_json JSONB NOT NULL,
  created_by UUID NOT NULL REFERENCES members(id),
  published_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (period_end >= period_start),
  -- the public monthly report never carries the shadow appendix
  CHECK (NOT (type = 'monthly' AND include_shadow))
);

-- A published report is final: its content can never change (spec 5.5). Mistakes are corrected in the next report.
CREATE OR REPLACE FUNCTION reports_locked() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' AND OLD.status = 'published' THEN RAISE EXCEPTION 'published report is locked'; END IF;
  IF TG_OP = 'UPDATE' AND OLD.status = 'published' THEN RAISE EXCEPTION 'published report is locked'; END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER reports_locked_trg BEFORE UPDATE OR DELETE ON reports FOR EACH ROW EXECUTE FUNCTION reports_locked();

-- The six mandatory fields of the corrections clause. A correction waits until a later report carries it.
CREATE TABLE report_corrections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  corrects_report_id UUID NOT NULL REFERENCES reports(id),
  error_details TEXT NOT NULL,
  previous_text TEXT NOT NULL,
  amended_text TEXT NOT NULL,
  causes TEXT NOT NULL,
  responsible TEXT NOT NULL,
  prevention TEXT NOT NULL,
  included_in_report_id UUID REFERENCES reports(id),
  created_by UUID NOT NULL REFERENCES members(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Agent 6 output: anonymous indicators per meeting, never names (spec 7.1).
CREATE TABLE meeting_quality_scores (
  pipeline_id UUID PRIMARY KEY REFERENCES meeting_minutes_pipeline(id),
  committee_code VARCHAR(10) NOT NULL REFERENCES committees(code),
  sentences INTEGER NOT NULL,
  decision_sentences INTEGER NOT NULL,
  task_sentences INTEGER NOT NULL,
  dispersion NUMERIC(5, 2) NOT NULL,
  resolution NUMERIC(5, 2) NOT NULL,
  computed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE data_exports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  created_by UUID NOT NULL REFERENCES members(id),
  storage_path TEXT NOT NULL,
  checksum TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  counts_json JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_milestones_committee ON milestones(committee_code, planned_date);
CREATE INDEX idx_reports_type ON reports(type, period_end);
