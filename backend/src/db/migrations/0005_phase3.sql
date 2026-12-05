-- Phase 3: decisions and tasks, agenda, joint meetings, private channels between committees.

CREATE TABLE decisions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  pipeline_id UUID NOT NULL REFERENCES meeting_minutes_pipeline(id),
  committee_code VARCHAR(10) NOT NULL REFERENCES committees(code),
  version_number VARCHAR(10) NOT NULL,
  text TEXT NOT NULL,
  status VARCHAR(10) NOT NULL CHECK (status IN ('approved', 'deferred', 'rejected', 'withdrawn')),
  superseded_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE tasks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  committee_code VARCHAR(10) NOT NULL REFERENCES committees(code),
  title TEXT NOT NULL,
  description TEXT,
  owner_id UUID NOT NULL REFERENCES members(id),
  created_by UUID NOT NULL REFERENCES members(id),
  decision_id UUID REFERENCES decisions(id),
  master_task_id UUID REFERENCES tasks(id),
  due_date DATE,
  status VARCHAR(15) NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_progress', 'blocked', 'pending_review', 'closed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  closed_at TIMESTAMPTZ,
  closed_by UUID REFERENCES members(id)
);

CREATE TABLE task_dependencies (
  task_id UUID NOT NULL REFERENCES tasks(id),
  blocked_by_task_id UUID NOT NULL REFERENCES tasks(id),
  PRIMARY KEY (task_id, blocked_by_task_id),
  CHECK (task_id <> blocked_by_task_id)
);

CREATE TABLE task_evidence (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id UUID NOT NULL REFERENCES tasks(id),
  author_id UUID NOT NULL REFERENCES members(id),
  note TEXT NOT NULL,
  ai_summary TEXT,
  review_outcome VARCHAR(10) CHECK (review_outcome IN ('closed', 'rejected')),
  review_note TEXT,
  reviewed_by UUID REFERENCES members(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE board_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  session_date DATE NOT NULL,
  status VARCHAR(10) NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'held')),
  created_by UUID NOT NULL REFERENCES members(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE agenda_proposals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  committee_code VARCHAR(10) NOT NULL REFERENCES committees(code),
  title TEXT NOT NULL,
  details TEXT,
  proposed_by UUID NOT NULL REFERENCES members(id),
  status VARCHAR(10) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'returned', 'deferred', 'rejected')),
  reason TEXT,
  session_id UUID REFERENCES board_sessions(id),
  decided_by UUID REFERENCES members(id),
  decided_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE joint_meeting_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  host_committee VARCHAR(10) NOT NULL REFERENCES committees(code),
  partner_committee VARCHAR(10) NOT NULL REFERENCES committees(code),
  title TEXT NOT NULL,
  proposed_at TIMESTAMPTZ NOT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'awaiting_partner' CHECK (status IN ('awaiting_partner', 'awaiting_host', 'confirmed', 'declined')),
  decline_reason TEXT,
  minute_pipeline_id UUID REFERENCES meeting_minutes_pipeline(id),
  partner_review VARCHAR(10) NOT NULL DEFAULT 'none' CHECK (partner_review IN ('none', 'pending', 'approved', 'returned', 'escalated')),
  partner_review_comments TEXT,
  created_by UUID NOT NULL REFERENCES members(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (host_committee <> partner_committee)
);

CREATE TABLE joint_meeting_responses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id UUID NOT NULL REFERENCES joint_meeting_requests(id),
  committee_code VARCHAR(10) NOT NULL,
  member_id UUID NOT NULL REFERENCES members(id),
  action VARCHAR(10) NOT NULL CHECK (action IN ('accept', 'counter', 'decline')),
  proposed_at TIMESTAMPTZ,
  reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE meetings ADD COLUMN joint_request_id UUID REFERENCES joint_meeting_requests(id);

-- One private thread per pair of committees, stored with the smaller code first.
CREATE TABLE message_threads (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  committee_a VARCHAR(10) NOT NULL REFERENCES committees(code),
  committee_b VARCHAR(10) NOT NULL REFERENCES committees(code),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (committee_a, committee_b),
  CHECK (committee_a < committee_b)
);

CREATE TABLE messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  thread_id UUID NOT NULL REFERENCES message_threads(id),
  from_committee VARCHAR(10) NOT NULL REFERENCES committees(code),
  sender_id UUID NOT NULL REFERENCES members(id),
  body TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE OR REPLACE FUNCTION messages_immutable() RETURNS trigger AS $$
BEGIN RAISE EXCEPTION 'messages are append-only'; END $$ LANGUAGE plpgsql;
CREATE TRIGGER messages_no_change BEFORE UPDATE OR DELETE ON messages
  FOR EACH ROW EXECUTE FUNCTION messages_immutable();

CREATE TABLE access_permits (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  thread_id UUID NOT NULL REFERENCES message_threads(id),
  requested_by UUID NOT NULL REFERENCES members(id),
  reason TEXT NOT NULL,
  status VARCHAR(10) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  decided_by UUID REFERENCES members(id),
  decided_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_tasks_owner ON tasks(owner_id, status);
CREATE INDEX idx_tasks_committee ON tasks(committee_code, status);
CREATE INDEX idx_decisions_committee ON decisions(committee_code, status) WHERE superseded_at IS NULL;
CREATE INDEX idx_messages_thread ON messages(thread_id, created_at);
