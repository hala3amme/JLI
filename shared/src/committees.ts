export const COMMITTEES = [
  { code: '00', nameAr: 'الهيئة الإدارية المنتخبة', suspended: false },
  { code: '01', nameAr: 'لجنة الاستقطاب', suspended: false },
  { code: '02', nameAr: 'لجنة الاتصال والإعلام', suspended: false },
  { code: '03', nameAr: 'لجنة أمانة السر', suspended: false },
  { code: '04', nameAr: 'لجنة التنظيم', suspended: false },
  { code: '05', nameAr: 'لجنة العضوية', suspended: false },
  { code: '06', nameAr: 'لجنة أمانة الصندوق', suspended: true },
] as const;

export type CommitteeCode = (typeof COMMITTEES)[number]['code'];
export const SECRETARIAT_COMMITTEE: CommitteeCode = '03';

/** Role names are a guess from the spec wording (plan open question 7). */
export const COMMITTEE_ROLES = [
  { code: 'member', nameAr: 'عضو لجنة' },
  { code: 'liaison', nameAr: 'ضابط ارتباط / ميسّر' },
  { code: 'coordinator', nameAr: 'منسق' },
  { code: 'deputy_coordinator', nameAr: 'نائب المنسق' },
  { code: 'secretary', nameAr: 'أمين السر' },
  { code: 'secretary_assistant', nameAr: 'مساعد أمين السر' },
] as const;
export type CommitteeRole = (typeof COMMITTEE_ROLES)[number]['code'];
