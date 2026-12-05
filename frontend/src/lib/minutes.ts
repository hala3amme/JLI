export interface Flag { id: string; category: 'number' | 'status' | 'name'; originalText: string | null; editedText: string; detail: string; resolution: string | null; justification: string | null }
export interface Minute {
  id: string; meetingRef: string; committeeCode: string; title: string; meetingDate: string; wizardStep: number;
  approvalStatus: string; versionNumber: string; slaDueAt: string | null; rawTranscript: string | null; purifiedTranscript: string | null;
  transcriptLocked: boolean; detailedMinuteText: string | null; summaryMinuteText: string | null; fidelityCheckStatus: string | null;
  committeeOverrideJustification: string | null; aiProvider: string;
  sources: { id: string; filename: string; category: string; pane: string; autoDeleteAt: string | null; deleted: boolean }[];
  flags: Flag[]; comments: { id: string; body: string; versionNumber: string; createdAt: string }[];
  versions: { versionNumber: string; lockedAt: string; reopenReason: string | null }[];
  reopenRequests: { id: string; reason: string; status: string; slaDueAt: string; decisionNote: string | null }[];
}
export interface MinuteRow { id: string; meetingRef: string; committeeCode: string; title: string; meetingDate: string; wizardStep: number; approvalStatus: string; versionNumber: string; fidelityCheckStatus: string | null; slaDueAt: string | null }

export const FLAG_CATEGORY_AR = { number: 'رقم أو موعد', status: 'حالة قرار', name: 'اسم مسؤول' } as const;
export const isEditable = (m: Minute) => ['draft', 'returned_word_comments'].includes(m.approvalStatus);
export const TRIAL_NOTICE = 'وضع تجريبي: لم يُربط مزوّد ذكاء اصطناعي بعد. التنقية والمحضر يعملان على النصوص، أما تفريغ التسجيلات الصوتية وقراءة ملفات PDF الممسوحة فتحتاج ربط المزوّد.';

export interface InboxItem { kind: string; title: string; link: string; dueAt?: string | null; overdue?: boolean }
export interface TaskRow { id: string; committeeCode: string; title: string; ownerId: string; ownerName: string; dueDate: string | null; status: string; hasOpenBlockers: boolean; overdue: boolean }
export interface TaskDetail {
  id: string; committeeCode: string; title: string; description: string | null; ownerId: string; ownerName: string; dueDate: string | null; status: string;
  evidence: { id: string; note: string; aiSummary: string | null; reviewOutcome: string | null; reviewNote: string | null; createdAt: string; author: string }[];
  blockedBy: { id: string; title: string; status: string }[];
}
export interface Decision { id: string; committeeCode: string; text: string; status: 'approved' | 'deferred' | 'rejected' | 'withdrawn'; versionNumber: string; meetingTitle: string }
export interface Proposal { id: string; committeeCode: string; title: string; details: string | null; status: string; reason: string | null; proposer: string }
export interface BoardSession { id: string; title: string; sessionDate: string; status: string; items: { id: string; committeeCode: string; title: string; details: string | null }[] }
export interface Joint { id: string; hostCommittee: string; partnerCommittee: string; title: string; proposedAt: string; status: string; declineReason: string | null; minuteId: string | null; partnerReview: string; partnerReviewComments: string | null }
export interface Thread { id: string; committeeA: string; committeeB: string; count: number; lastAt: string | null }
export interface ThreadView { id: string; committeeA: string; committeeB: string; masked: boolean; messages: { id: string; fromCommittee: string; sender: string; body: string; createdAt: string }[] }
export interface RadarRow { committeeCode: string; suspended: boolean; openTasks: number; closedTasks: number; overdueTasks: number; completionPct: number | null; minutesAwaiting: number; minutesApproved: number; sayDo: number | null }

export const JOINT_STATUS_AR: Record<string, string> = { awaiting_partner: 'بانتظار اللجنة الشريكة', awaiting_host: 'بانتظار اللجنة المضيفة', confirmed: 'الموعد مثبّت', declined: 'اعتُذر عنه' };
export const PARTNER_REVIEW_AR: Record<string, string> = { none: 'لم يُرسل', pending: 'بانتظار اعتماد الشريك', approved: 'اعتمده الشريك', returned: 'أعاده الشريك بتعديلات', escalated: 'رُفع الخلاف لأمانة السر' };
export const PROPOSAL_STATUS_AR: Record<string, string> = { pending: 'قيد النظر', accepted: 'مقبول', returned: 'أُعيد للاستكمال', deferred: 'مؤجّل', rejected: 'مرفوض' };
export const COORDINATOR_ROLES = ['coordinator', 'deputy_coordinator'];
export interface ThreadOverview { id: string; committeeA: string; committeeB: string; count: number; permit: 'none' | 'pending' | 'approved' | 'rejected' | 'expired' }
export const PERMIT_AR: Record<string, string> = { none: 'بلا إذن', pending: 'الطلب معلّق', approved: 'الإذن ساري', rejected: 'رُفض الطلب', expired: 'انتهى الإذن' };
