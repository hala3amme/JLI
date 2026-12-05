import { sql } from 'drizzle-orm';
import {
  bigserial, boolean, integer, jsonb, pgTable, smallint, text, timestamp, uuid, varchar,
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
