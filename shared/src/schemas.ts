import { z } from 'zod';
import { REVIEW_INTERVALS } from './permissions';
import { COMMITTEE_ROLES } from './committees';

export const usernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9._-]{3,40}$/, 'اسم المستخدم: ٣ إلى ٤٠ حرفاً إنجليزياً أو أرقاماً أو . _ -');

export const passwordSchema = z.string().min(10, 'كلمة المرور ١٠ أحرف على الأقل').max(200);

export const loginSchema = z.object({ username: usernameSchema, password: z.string().min(1).max(200) });
export const totpCodeSchema = z.object({ code: z.string().regex(/^\d{6}$/, 'الرمز مكوّن من ٦ أرقام') });
export const recoveryCodeSchema = z.object({ recoveryCode: z.string().trim().min(8).max(40) });
export const changePasswordSchema = z.object({ newPassword: passwordSchema });

export const permissionGrantSchema = z.object({
  permissionKey: z.number().int().min(1).max(15),
  isEnabled: z.boolean(),
  durationMode: z.enum(['permanent', 'temporary']).default('permanent'),
  expiresAt: z.string().datetime().nullable().optional(),
  reviewInterval: z.enum(REVIEW_INTERVALS).default('1m'),
});

export const membershipSchema = z.object({
  committeeCode: z.string().regex(/^0[0-6]$/),
  role: z.enum(COMMITTEE_ROLES.map((r) => r.code) as [string, ...string[]]),
});

export const createMemberSchema = z.object({
  username: usernameSchema,
  fullNameAr: z.string().trim().min(3).max(120),
  initialPassword: passwordSchema,
  memberships: z.array(membershipSchema).min(1),
  permissions: z.array(permissionGrantSchema).default([]),
});

export const setPermissionsSchema = z.object({ permissions: z.array(permissionGrantSchema) });
export const freezeMemberSchema = z.object({
  reason: z.string().trim().min(5).max(500),
  handedOverTo: z.string().uuid().nullable().optional(),
});
export const viewAsStartSchema = z.object({
  mode: z.enum(['role', 'user']),
  targetMemberId: z.string().uuid().optional(),
  targetRole: z.string().optional(),
  reason: z.string().trim().max(300).optional(),
});

export type LoginInput = z.infer<typeof loginSchema>;
export type CreateMemberInput = z.infer<typeof createMemberSchema>;
export type PermissionGrantInput = z.infer<typeof permissionGrantSchema>;

// ---- Minutes (phase 2) ----
export const createMinuteSchema = z.object({
  committeeCode: z.string().regex(/^0[0-6]$/),
  title: z.string().trim().min(3, 'عنوان الاجتماع قصير جداً').max(200),
  meetingDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'تاريخ غير صالح'),
});
export const textSourceSchema = z.object({ text: z.string().trim().min(10, 'النص قصير جداً').max(500_000) });
export const transcriptEditSchema = z.object({ text: z.string().trim().min(1).max(1_000_000) });
export const detailedEditSchema = z.object({ text: z.string().trim().min(1).max(1_000_000) });
export const resolveFlagSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('revert') }),
  z.object({ action: z.literal('justify'), justification: z.string().trim().min(10, 'اكتب مبرراً رسمياً (١٠ أحرف على الأقل)').max(2000) }),
]);
export const returnMinuteSchema = z.object({ comments: z.array(z.string().trim().min(3).max(2000)).min(1, 'أضف تعليقاً واحداً على الأقل') });
export const reopenRequestSchema = z.object({ reason: z.string().trim().min(10, 'اذكر سبب إعادة الفتح').max(2000) });
export const reopenDecisionSchema = z.object({ approve: z.boolean(), note: z.string().trim().max(1000).optional() });

export const APPROVAL_STATUS_AR: Record<string, string> = {
  draft: 'مسودة',
  submitted_to_secretariat: 'بانتظار أمانة السر',
  returned_word_comments: 'أُعيد بتعليقات',
  locked_published: 'معتمد ومقفل',
};
export const DECISION_CLASS_AR = { approved: 'معتمد', deferred: 'مؤجّل', rejected: 'مرفوض', withdrawn: 'مسحوب' } as const;
export type DecisionClass = keyof typeof DECISION_CLASS_AR;

// ---- Phase 3: tasks, agenda, joint meetings, messages ----
const uuid = z.string().uuid();
export const TASK_STATUS_AR: Record<string, string> = { open: 'جديدة', in_progress: 'قيد التنفيذ', blocked: 'معلّقة', pending_review: 'بانتظار المراجعة', closed: 'مغلقة' };
export const createTaskSchema = z.object({
  committeeCode: z.string().regex(/^0[0-6]$/),
  title: z.string().trim().min(3, 'عنوان المهمة قصير جداً').max(200),
  description: z.string().trim().max(2000).optional(),
  ownerId: uuid,
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  decisionId: uuid.optional(),
  milestoneId: uuid.optional(),
});
export const taskStatusSchema = z.object({ status: z.enum(['open', 'in_progress', 'blocked']) });
export const blockerSchema = z.object({ blockedByTaskId: uuid });
export const evidenceSchema = z.object({ note: z.string().trim().min(10, 'صف ما أُنجز في ١٠ أحرف على الأقل').max(5000) });
export const taskReviewSchema = z.object({ outcome: z.enum(['close', 'reject']), note: z.string().trim().max(1000).optional() });

export const proposalSchema = z.object({
  committeeCode: z.string().regex(/^0[0-6]$/),
  title: z.string().trim().min(3, 'عنوان البند قصير جداً').max(200),
  details: z.string().trim().max(3000).optional(),
});
export const proposalDecisionSchema = z.object({
  action: z.enum(['accept', 'return', 'defer', 'reject']),
  reason: z.string().trim().max(1000).optional(),
  sessionId: uuid.optional(),
});
export const boardSessionSchema = z.object({ title: z.string().trim().min(3).max(200), sessionDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) });

export const jointRequestSchema = z.object({
  hostCommittee: z.string().regex(/^0[0-6]$/),
  partnerCommittee: z.string().regex(/^0[0-6]$/),
  title: z.string().trim().min(3).max(200),
  proposedAt: z.string().datetime(),
});
export const jointRespondSchema = z.object({
  action: z.enum(['accept', 'counter', 'decline']),
  proposedAt: z.string().datetime().optional(),
  reason: z.string().trim().max(1000).optional(),
});
export const jointReviewSchema = z.object({
  action: z.enum(['approve', 'return', 'escalate']),
  comments: z.string().trim().max(2000).optional(),
});

export const sendMessageSchema = z.object({ fromCommittee: z.string().regex(/^0[0-6]$/), body: z.string().trim().min(1, 'الرسالة فارغة').max(5000) });
export const accessRequestSchema = z.object({ reason: z.string().trim().min(10, 'اذكر مبرر طلب الاطلاع').max(1000) });
export const accessDecisionSchema = z.object({ approve: z.boolean() });

// ---- Phase 4: timeline, reports, exports ----
export const TIMELINE_LEVELS = ['weekly', 'biweekly', 'monthly', 'quarterly'] as const;
export const TIMELINE_LEVEL_AR: Record<(typeof TIMELINE_LEVELS)[number], string> = { weekly: 'أسبوعي', biweekly: 'نصف شهري', monthly: 'شهري', quarterly: 'ربع سنوي' };
const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'تاريخ غير صالح');
export const milestoneSchema = z.object({
  committeeCode: z.string().regex(/^0[0-6]$/),
  title: z.string().trim().min(3, 'عنوان المحطة قصير جداً').max(200),
  level: z.enum(TIMELINE_LEVELS),
  plannedDate: isoDay,
  decisionId: z.string().uuid().optional(),
  parentId: z.string().uuid().optional(),
});
export const milestoneDoneSchema = z.object({ actualDate: isoDay });
export const REPORT_TYPES_AR = { weekly: 'تقرير أسبوعي (داخلي)', biweekly: 'تقرير نصف شهري (داخلي)', monthly: 'التقرير الشهري للهيئة العامة' } as const;
export const reportSchema = z.object({
  type: z.enum(['weekly', 'biweekly', 'monthly']),
  periodStart: isoDay,
  periodEnd: isoDay,
  includeShadow: z.boolean().default(false),
});
export const correctionSchema = z.object({
  errorDetails: z.string().trim().min(5, 'اكتب تفاصيل الخطأ'),
  previousText: z.string().trim().min(1, 'اكتب النص السابق'),
  amendedText: z.string().trim().min(1, 'اكتب النص المعدّل'),
  causes: z.string().trim().min(5, 'اكتب أسباب الخطأ'),
  responsible: z.string().trim().min(2, 'اكتب المسؤول'),
  prevention: z.string().trim().min(5, 'اكتب آلية عدم التكرار'),
});
