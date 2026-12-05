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
