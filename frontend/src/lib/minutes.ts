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
