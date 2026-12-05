/** The 15 Meta-style permission keys (spec section 6). */
export const PERMISSION_KEYS = [
  { key: 1, code: 'minutes_upload', nameAr: 'رفع وتفريغ المحاضر', conditional: true },
  { key: 2, code: 'live_facilitator', nameAr: 'وضع ميسّر الاجتماعات المباشر', conditional: false },
  { key: 3, code: 'minutes_edit_submit', nameAr: 'التعديل الصياغي في المحضر الموسّع والرفع للاعتماد', conditional: true },
  { key: 4, code: 'minutes_approve_lock', nameAr: 'الاعتماد النهائي وقفل المحضر أو إعادة فتحه', conditional: false },
  { key: 5, code: 'daily_execution_kpis', nameAr: 'التحديث التنفيذي اليومي والمؤشرات', conditional: false },
  { key: 6, code: 'board_agenda_items', nameAr: 'ترحيل بنود لأجندة الهيئة الإدارية', conditional: true },
  { key: 7, code: 'coordination_joint', nameAr: 'التنسيق والاجتماعات البينية (مركز المنسق)', conditional: false },
  { key: 8, code: 'reveal_speakers', nameAr: 'كشف أسماء المتحدثين في تقييم جودة الاجتماعات', conditional: false },
  { key: 9, code: 'export_data', nameAr: 'تصدير البيانات والتقارير (PDF / DOCX / Excel)', conditional: true },
  { key: 10, code: 'shadow_governance', nameAr: 'الاطلاع على شاشة حكومة الظل', conditional: false },
  { key: 11, code: 'review_comments', nameAr: 'إضافة تعليقات المراجعة (Word)', conditional: false },
  { key: 12, code: 'official_correspondence', nameAr: 'المراسلات الرسمية باسم اللجنة أو المنسق', conditional: false },
  { key: 13, code: 'view_other_committees', nameAr: 'مشاهدة أعمال اللجان الأخرى (للقراءة فقط)', conditional: false },
  { key: 14, code: 'reopen_request', nameAr: 'تقديم طلب إعادة فتح محضر أو خطة معتمدة', conditional: true },
  { key: 15, code: 'view_coordinator_work', nameAr: 'الاطلاع على أعمال المنسق ونائب المنسق (للقراءة فقط)', conditional: false },
] as const;

export type PermissionKeyNumber = (typeof PERMISSION_KEYS)[number]['key'];

/** Keys only the Secretariat may hold, per the spec (4 final approval, 10 shadow governance). */
export const SECRETARIAT_ONLY_KEYS: PermissionKeyNumber[] = [4, 10];

export const REVIEW_INTERVALS = ['2w', '1m', '3m', '6m'] as const;
export type ReviewInterval = (typeof REVIEW_INTERVALS)[number];
export const REVIEW_INTERVAL_LABELS_AR: Record<ReviewInterval, string> = {
  '2w': 'كل أسبوعين',
  '1m': 'كل شهر',
  '3m': 'كل ٣ أشهر',
  '6m': 'كل ٦ أشهر',
};
