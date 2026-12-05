import { sql } from 'drizzle-orm';
import {
  bigserial, boolean, date, integer, jsonb, pgTable, smallint, text, timestamp, uuid, varchar,
} from 'drizzle-orm/pg-core';

const tz = (name: string) => timestamp(name, { withTimezone: true });

export const committees = pgTable('committees', {
  code: varchar('code', { length: 10 }).primaryKey(),
  nameAr: text('name_ar').notNull(),
  status: varchar('status', { length: 12 }).notNull().default('active'),
});

export const members = pgTable('members', {
  id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
  username: varchar('username', { length: 40 }).notNull().unique(),
  fullNameAr: text('full_name_ar').notNull(),
  passwordHash: text('password_hash').notNull(),
  mustChangePassword: boolean('must_change_password').notNull().default(true),
  totpSecretEnc: text('totp_secret_enc'),
  totpEnrolledAt: tz('totp_enrolled_at'),
  status: varchar('status', { length: 10 }).notNull().default('active'),
  frozenAt: tz('frozen_at'),
  frozenReason: text('frozen_reason'),
  handedOverTo: uuid('handed_over_to'),
  failedLogins: integer('failed_logins').notNull().default(0),
  lockedUntil: tz('locked_until'),
  createdBy: uuid('created_by'),
  createdAt: tz('created_at').notNull().defaultNow(),
});

export const committeeMemberships = pgTable('committee_memberships', {
  id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
  memberId: uuid('member_id').notNull(),
  committeeCode: varchar('committee_code', { length: 10 }).notNull(),
  role: varchar('role', { length: 30 }).notNull(),
  validFrom: tz('valid_from').notNull().defaultNow(),
  validTo: tz('valid_to'),
});

export const permissionKeys = pgTable('permission_keys', {
  key: smallint('key').primaryKey(),
  code: varchar('code', { length: 40 }).notNull(),
  nameAr: text('name_ar').notNull(),
  conditional: boolean('conditional').notNull().default(false),
});

export const memberPermissions = pgTable('member_permissions', {
  id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
  memberId: uuid('member_id').notNull(),
  permissionKey: smallint('permission_key').notNull(),
  isEnabled: boolean('is_enabled').notNull().default(false),
  durationMode: varchar('duration_mode', { length: 15 }).notNull().default('permanent'),
  expiresAt: tz('expires_at'),
  grantedBy: uuid('granted_by'),
  reviewInterval: varchar('review_interval', { length: 5 }).default('1m'),
  updatedAt: tz('updated_at').defaultNow(),
});

export const permissionReviews = pgTable('permission_reviews', {
  id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
  memberPermissionId: uuid('member_permission_id').notNull(),
  reviewedBy: uuid('reviewed_by').notNull(),
  outcome: varchar('outcome', { length: 10 }).notNull(),
  reviewedAt: tz('reviewed_at').notNull().defaultNow(),
});

export const viewAsSessions = pgTable('view_as_sessions', {
  id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
  secretariatMemberId: uuid('secretariat_member_id').notNull(),
  mode: varchar('mode', { length: 5 }).notNull(),
  targetMemberId: uuid('target_member_id'),
  targetRole: varchar('target_role', { length: 30 }),
  reason: text('reason'),
  startedAt: tz('started_at').notNull().defaultNow(),
  endedAt: tz('ended_at'),
});

export const sessions = pgTable('sessions', {
  id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
  memberId: uuid('member_id').notNull(),
  tokenHash: text('token_hash').notNull().unique(),
  stage: varchar('stage', { length: 12 }).notNull(),
  viewAsId: uuid('view_as_id'),
  ip: text('ip'),
  userAgent: text('user_agent'),
  createdAt: tz('created_at').notNull().defaultNow(),
  expiresAt: tz('expires_at').notNull(),
  revokedAt: tz('revoked_at'),
});

export const recoveryCodes = pgTable('recovery_codes', {
  id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
  memberId: uuid('member_id').notNull(),
  codeHash: text('code_hash').notNull(),
  usedAt: tz('used_at'),
});

export const auditLogs = pgTable('audit_logs', {
  id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
  seq: bigserial('seq', { mode: 'number' }),
  actorId: uuid('actor_id').notNull(),
  actionType: varchar('action_type', { length: 60 }).notNull(),
  targetEntity: varchar('target_entity', { length: 60 }),
  detailsJson: jsonb('details_json').notNull(),
  createdAt: tz('created_at').notNull().defaultNow(),
  prevHash: text('prev_hash'),
  rowHash: text('row_hash'),
});

export const meetings = pgTable('meetings', {
  id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
  meetingRef: varchar('meeting_ref', { length: 40 }).notNull().unique(),
  committeeCode: varchar('committee_code', { length: 10 }).notNull(),
  title: text('title').notNull(),
  meetingDate: date('meeting_date').notNull(),
  createdBy: uuid('created_by').notNull(),
  createdAt: tz('created_at').notNull().defaultNow(),
});

export const minutesPipeline = pgTable('meeting_minutes_pipeline', {
  id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
  meetingRef: varchar('meeting_ref', { length: 40 }).notNull().unique(),
  entityCode: varchar('entity_code', { length: 10 }).notNull(),
  wizardStep: smallint('wizard_step').notNull().default(1),
  rawTranscript: text('raw_transcript'),
  purifiedTranscript: text('purified_transcript'),
  transcriptLocked: boolean('transcript_locked').notNull().default(false),
  transcriptLockedAt: tz('transcript_locked_at'),
  transcriptLockedBy: uuid('transcript_locked_by'),
  detailedMinuteText: text('detailed_minute_text'),
  fidelityCheckStatus: varchar('fidelity_check_status', { length: 30 }).default('pending'),
  fidelityMismatchDetails: text('fidelity_mismatch_details'),
  committeeOverrideJustification: text('committee_override_justification'),
  summaryMinuteText: text('summary_minute_text'),
  summarySyncedAt: tz('summary_synced_at'),
  versionNumber: varchar('version_number', { length: 10 }).notNull().default('v1.0'),
  approvalStatus: varchar('approval_status', { length: 30 }).notNull().default('draft'),
  slaDueAt: tz('sla_due_at'),
  lockedBySecretariat: uuid('locked_by_secretariat'),
  lockedAt: tz('locked_at'),
  createdAt: tz('created_at').defaultNow(),
});

export const minuteSourceFiles = pgTable('minute_source_files', {
  id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
  pipelineId: uuid('pipeline_id').notNull(),
  paneType: varchar('pane_type', { length: 15 }).notNull(),
  originalFilename: text('original_filename').notNull(),
  fileCategory: varchar('file_category', { length: 30 }).notNull(),
  videoTrackStripped: boolean('video_track_stripped').default(false),
  audioNormalized16khz: boolean('audio_normalized_16khz').default(false),
  storageBucketPath: text('storage_bucket_path').notNull(),
  autoDeleteAt: tz('auto_delete_at'),
  deletedAt: tz('deleted_at'),
  createdAt: tz('created_at').defaultNow(),
});

export const minuteGenerated = pgTable('minute_generated', {
  pipelineId: uuid('pipeline_id').primaryKey(),
  detailedText: text('detailed_text').notNull(),
  decisionsJson: jsonb('decisions_json').notNull().default([]),
  provider: varchar('provider', { length: 30 }).notNull(),
  generatedAt: tz('generated_at').notNull().defaultNow(),
});

export const fidelityFlags = pgTable('fidelity_flags', {
  id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
  pipelineId: uuid('pipeline_id').notNull(),
  category: varchar('category', { length: 12 }).notNull(),
  originalText: text('original_text'),
  editedText: text('edited_text').notNull(),
  detail: text('detail').notNull(),
  resolution: varchar('resolution', { length: 10 }),
  justification: text('justification'),
  createdAt: tz('created_at').notNull().defaultNow(),
  resolvedAt: tz('resolved_at'),
  resolvedBy: uuid('resolved_by'),
});

export const minuteVersions = pgTable('minute_versions', {
  id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
  pipelineId: uuid('pipeline_id').notNull(),
  versionNumber: varchar('version_number', { length: 10 }).notNull(),
  detailedMinuteText: text('detailed_minute_text').notNull(),
  summaryMinuteText: text('summary_minute_text').notNull(),
  fidelityCheckStatus: varchar('fidelity_check_status', { length: 30 }),
  committeeOverrideJustification: text('committee_override_justification'),
  lockedBy: uuid('locked_by').notNull(),
  lockedAt: tz('locked_at').notNull().defaultNow(),
  reopenReason: text('reopen_reason'),
});

export const minuteComments = pgTable('minute_comments', {
  id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
  pipelineId: uuid('pipeline_id').notNull(),
  authorId: uuid('author_id').notNull(),
  body: text('body').notNull(),
  versionNumber: varchar('version_number', { length: 10 }).notNull(),
  createdAt: tz('created_at').notNull().defaultNow(),
});

export const minuteReopenRequests = pgTable('minute_reopen_requests', {
  id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
  pipelineId: uuid('pipeline_id').notNull(),
  requestedBy: uuid('requested_by').notNull(),
  reason: text('reason').notNull(),
  status: varchar('status', { length: 10 }).notNull().default('pending'),
  slaDueAt: tz('sla_due_at').notNull(),
  decidedBy: uuid('decided_by'),
  decidedAt: tz('decided_at'),
  decisionNote: text('decision_note'),
  createdAt: tz('created_at').notNull().defaultNow(),
});

export const aiJobs = pgTable('ai_jobs', {
  id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
  pipelineId: uuid('pipeline_id'),
  agent: smallint('agent').notNull(),
  provider: varchar('provider', { length: 30 }).notNull(),
  status: varchar('status', { length: 10 }).notNull().default('running'),
  error: text('error'),
  createdAt: tz('created_at').notNull().defaultNow(),
  finishedAt: tz('finished_at'),
});
