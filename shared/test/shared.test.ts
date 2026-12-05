import { describe, expect, it } from 'vitest';
import {
  COMMITTEES, COMMITTEE_ROLES, PERMISSION_KEYS, REVIEW_INTERVALS, REVIEW_INTERVAL_LABELS_AR, SECRETARIAT_ONLY_KEYS,
  accessRequestSchema, blockerSchema, boardSessionSchema, changePasswordSchema, createMemberSchema, createMinuteSchema, createTaskSchema,
  evidenceSchema, jointRequestSchema, jointRespondSchema, jointReviewSchema, loginSchema, permissionGrantSchema, proposalDecisionSchema,
  proposalSchema, recoveryCodeSchema, reopenDecisionSchema, reopenRequestSchema, resolveFlagSchema, returnMinuteSchema, sendMessageSchema,
  setPermissionsSchema, freezeMemberSchema, taskReviewSchema, taskStatusSchema, textSourceSchema, totpCodeSchema, usernameSchema,
  viewAsStartSchema, detailedEditSchema, transcriptEditSchema, accessDecisionSchema, APPROVAL_STATUS_AR, DECISION_CLASS_AR, TASK_STATUS_AR, passwordSchema,
} from '../src';

const uuid = '11111111-1111-4111-8111-111111111111';

describe('catalogues', () => {
  it('lists exactly the 15 permission keys, numbered 1 to 15, each with an Arabic name', () => {
    expect(PERMISSION_KEYS.map((k) => k.key)).toEqual(Array.from({ length: 15 }, (_, i) => i + 1));
    PERMISSION_KEYS.forEach((k) => expect(k.nameAr).toMatch(/[؀-ۿ]/));
    expect(new Set(PERMISSION_KEYS.map((k) => k.code)).size).toBe(15);
  });
  it('keeps final approval (4) and shadow governance (10) for the Secretariat', () => {
    expect(SECRETARIAT_ONLY_KEYS).toEqual([4, 10]);
  });
  it('has seven committees with only the Treasury suspended', () => {
    expect(COMMITTEES.map((c) => c.code)).toEqual(['00', '01', '02', '03', '04', '05', '06']);
    expect(COMMITTEES.filter((c) => c.suspended).map((c) => c.code)).toEqual(['06']);
  });
  it('labels every role, review interval and status in Arabic', () => {
    expect(COMMITTEE_ROLES).toHaveLength(6);
    REVIEW_INTERVALS.forEach((i) => expect(REVIEW_INTERVAL_LABELS_AR[i]).toBeTruthy());
    expect(APPROVAL_STATUS_AR.locked_published).toBe('معتمد ومقفل');
    expect(Object.keys(DECISION_CLASS_AR)).toEqual(['approved', 'deferred', 'rejected', 'withdrawn']);
    expect(TASK_STATUS_AR.closed).toBe('مغلقة');
  });
});

describe('login and member schemas', () => {
  it('normalises usernames and rejects bad ones with an Arabic message', () => {
    expect(usernameSchema.parse('  Sara.Ahmad ')).toBe('sara.ahmad');
    for (const bad of ['ab', 'has space', 'عربي', 'x'.repeat(41)]) {
      const r = usernameSchema.safeParse(bad);
      expect(r.success).toBe(false);
      if (!r.success) expect(r.error.issues[0].message).toMatch(/اسم المستخدم/);
    }
  });
  it('requires strong enough passwords', () => {
    expect(passwordSchema.safeParse('short').success).toBe(false);
    expect(passwordSchema.safeParse('long-enough-1').success).toBe(true);
    expect(changePasswordSchema.safeParse({ newPassword: 'x' }).success).toBe(false);
  });
  it('accepts login, 2FA and recovery inputs only in their exact shape', () => {
    expect(loginSchema.safeParse({ username: 'sara', password: 'x' }).success).toBe(true);
    expect(loginSchema.safeParse({ username: 'sara', password: '' }).success).toBe(false);
    expect(totpCodeSchema.safeParse({ code: '123456' }).success).toBe(true);
    for (const code of ['12345', '1234567', 'abcdef']) expect(totpCodeSchema.safeParse({ code }).success).toBe(false);
    expect(recoveryCodeSchema.safeParse({ recoveryCode: 'abcde-12345' }).success).toBe(true);
    expect(recoveryCodeSchema.safeParse({ recoveryCode: 'x' }).success).toBe(false);
  });
  it('applies defaults to permission grants and rejects keys outside 1..15', () => {
    expect(permissionGrantSchema.parse({ permissionKey: 3, isEnabled: true })).toMatchObject({ durationMode: 'permanent', reviewInterval: '1m' });
    expect(permissionGrantSchema.safeParse({ permissionKey: 16, isEnabled: true }).success).toBe(false);
    expect(permissionGrantSchema.safeParse({ permissionKey: 0, isEnabled: true }).success).toBe(false);
    expect(permissionGrantSchema.safeParse({ permissionKey: 1, isEnabled: true, reviewInterval: '9m' }).success).toBe(false);
    expect(setPermissionsSchema.safeParse({ permissions: [] }).success).toBe(true);
  });
  it('validates a new member', () => {
    const ok = { username: 'new.member', fullNameAr: 'عضو جديد', initialPassword: 'long-enough-1', memberships: [{ committeeCode: '02', role: 'member' }] };
    expect(createMemberSchema.parse(ok).permissions).toEqual([]);
    expect(createMemberSchema.safeParse({ ...ok, memberships: [] }).success).toBe(false);
    expect(createMemberSchema.safeParse({ ...ok, memberships: [{ committeeCode: '09', role: 'member' }] }).success).toBe(false);
    expect(createMemberSchema.safeParse({ ...ok, memberships: [{ committeeCode: '02', role: 'king' }] }).success).toBe(false);
    expect(freezeMemberSchema.safeParse({ reason: 'abc' }).success).toBe(false);
    expect(freezeMemberSchema.safeParse({ reason: 'انتهاء المهمة', handedOverTo: uuid }).success).toBe(true);
    expect(viewAsStartSchema.safeParse({ mode: 'role', targetRole: 'member' }).success).toBe(true);
    expect(viewAsStartSchema.safeParse({ mode: 'other' }).success).toBe(false);
  });
});

describe('minutes schemas', () => {
  it('validates meetings, sources and edits', () => {
    expect(createMinuteSchema.safeParse({ committeeCode: '02', title: 'اجتماع', meetingDate: '2026-12-01' }).success).toBe(true);
    expect(createMinuteSchema.safeParse({ committeeCode: '02', title: 'x', meetingDate: '2026-12-01' }).success).toBe(false);
    expect(createMinuteSchema.safeParse({ committeeCode: '02', title: 'اجتماع', meetingDate: '1/12/2026' }).success).toBe(false);
    expect(textSourceSchema.safeParse({ text: 'قصير' }).success).toBe(false);
    expect(transcriptEditSchema.safeParse({ text: '' }).success).toBe(false);
    expect(detailedEditSchema.safeParse({ text: 'نص' }).success).toBe(true);
  });
  it('requires a written justification to keep a contradicting edit', () => {
    expect(resolveFlagSchema.safeParse({ action: 'revert' }).success).toBe(true);
    expect(resolveFlagSchema.safeParse({ action: 'justify', justification: 'قصير' }).success).toBe(false);
    expect(resolveFlagSchema.safeParse({ action: 'justify', justification: 'مبرر رسمي مكتوب' }).success).toBe(true);
    expect(resolveFlagSchema.safeParse({ action: 'delete' }).success).toBe(false);
  });
  it('needs comments to return a minute and a reason to reopen one', () => {
    expect(returnMinuteSchema.safeParse({ comments: [] }).success).toBe(false);
    expect(returnMinuteSchema.safeParse({ comments: ['ملاحظة'] }).success).toBe(true);
    expect(reopenRequestSchema.safeParse({ reason: 'قصير' }).success).toBe(false);
    expect(reopenDecisionSchema.safeParse({ approve: true }).success).toBe(true);
    expect(reopenDecisionSchema.safeParse({ approve: 'yes' }).success).toBe(false);
  });
});

describe('workspace schemas', () => {
  it('validates tasks, evidence and reviews', () => {
    expect(createTaskSchema.safeParse({ committeeCode: '02', title: 'مهمة', ownerId: uuid }).success).toBe(true);
    expect(createTaskSchema.safeParse({ committeeCode: '02', title: 'م', ownerId: uuid }).success).toBe(false);
    expect(createTaskSchema.safeParse({ committeeCode: '02', title: 'مهمة', ownerId: 'x' }).success).toBe(false);
    expect(taskStatusSchema.safeParse({ status: 'closed' }).success).toBe(false);
    expect(blockerSchema.safeParse({ blockedByTaskId: uuid }).success).toBe(true);
    expect(evidenceSchema.safeParse({ note: 'قصير' }).success).toBe(false);
    expect(taskReviewSchema.safeParse({ outcome: 'close' }).success).toBe(true);
    expect(taskReviewSchema.safeParse({ outcome: 'maybe' }).success).toBe(false);
  });
  it('validates agenda items and sessions', () => {
    expect(proposalSchema.safeParse({ committeeCode: '02', title: 'بند' }).success).toBe(true);
    expect(proposalDecisionSchema.safeParse({ action: 'accept', sessionId: uuid }).success).toBe(true);
    expect(proposalDecisionSchema.safeParse({ action: 'ignore' }).success).toBe(false);
    expect(boardSessionSchema.safeParse({ title: 'جلسة', sessionDate: 'غدا' }).success).toBe(false);
  });
  it('validates joint meetings and messages', () => {
    const j = { hostCommittee: '02', partnerCommittee: '04', title: 'اجتماع', proposedAt: '2026-12-15T09:00:00.000Z' };
    expect(jointRequestSchema.safeParse(j).success).toBe(true);
    expect(jointRequestSchema.safeParse({ ...j, proposedAt: 'غدا' }).success).toBe(false);
    expect(jointRespondSchema.safeParse({ action: 'counter', proposedAt: j.proposedAt }).success).toBe(true);
    expect(jointRespondSchema.safeParse({ action: 'maybe' }).success).toBe(false);
    expect(jointReviewSchema.safeParse({ action: 'escalate', comments: 'خلاف' }).success).toBe(true);
    expect(sendMessageSchema.safeParse({ fromCommittee: '02', body: ' ' }).success).toBe(false);
    expect(accessRequestSchema.safeParse({ reason: 'قصير' }).success).toBe(false);
    expect(accessDecisionSchema.safeParse({ approve: false }).success).toBe(true);
  });
});
