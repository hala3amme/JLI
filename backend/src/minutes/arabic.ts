import type { DecisionClass } from '@jli/shared';

const INDIC = '٠١٢٣٤٥٦٧٨٩';
const PERSO = '۰۱۲۳۴۵۶۷۸۹';

/** Comparison form: Western digits, no diacritics or tatweel, unified alef/ya/ta marbuta. */
export function normalizeArabic(s: string): string {
  return s
    .replace(/[٠-٩]/g, (d) => String(INDIC.indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String(PERSO.indexOf(d)))
    .replace(/[ً-ٰٟـ]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Sentences end at . ؟ ! ؛ or a line break; headings without a full stop are their own line. */
export function splitSentences(text: string): string[] {
  return text
    .split(/(?<=[.؟?!])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

const STATUS_STEMS: Record<DecisionClass, string[]> = {
  approved: ['معتمد', 'اعتمد', 'اعتماد', 'وافق', 'موافقه', 'تقرر', 'قرر'],
  deferred: ['موجل', 'مؤجل', 'تاجيل', 'ارجاء', 'ترحيل', 'اجل'],
  rejected: ['مرفوض', 'رفض', 'رفضت', 'رفضه'],
  withdrawn: ['مسحوب', 'سحب', 'انسحاب', 'تسحب'],
};
const STATUS_ORDER: DecisionClass[] = ['withdrawn', 'rejected', 'deferred', 'approved'];

export function statusesIn(sentence: string): Set<DecisionClass> {
  const words = normalizeArabic(sentence).split(/[\s،,:؛()\-]+/).filter(Boolean);
  // a leading conjunction or preposition (و، ف، ب، ل) may be glued to the word
  const forms = words.flatMap((w) => (/^[وفبل]/.test(w) ? [w, w.slice(1)] : [w]));
  const found = new Set<DecisionClass>();
  for (const cls of STATUS_ORDER) {
    const stems = STATUS_STEMS[cls].map(normalizeArabic);
    if (forms.some((w) => stems.some((st) => w === st || w === 'ال' + st || w.startsWith(st)))) found.add(cls);
  }
  return found;
}

export function numbersIn(sentence: string): Set<string> {
  const out = new Set<string>();
  for (const m of normalizeArabic(sentence).matchAll(/\d+(?:[.,]\d+)*/g)) out.add(m[0].replace(/,/g, ''));
  return out;
}

const TITLE = '(?:الاستاذ|الاستاذه|الدكتور|الدكتوره|المهندس|المهندسه|السيد|السيده|النائب|الشيخ)';
const NOT_A_NAME = new Set(['المسوول', 'الي', 'علي', 'عن', 'من', 'هو', 'هي', 'تولي', 'يتولي', 'كان', 'قال']);
export function namesIn(sentence: string): Set<string> {
  const out = new Set<string>();
  const re = new RegExp(`${TITLE}\\s+([\\u0621-\\u064A]+)(?:\\s+([\\u0621-\\u064A]+))?`, 'g');
  for (const m of normalizeArabic(sentence).matchAll(re)) {
    // Keep a second word only when it looks like a family name, not a glued preposition or common word.
    const second = m[2] && m[2].length >= 3 && !/^[بلوفس]/.test(m[2]) && !NOT_A_NAME.has(m[2]) ? ` ${m[2]}` : '';
    out.add(`${m[1]}${second}`);
  }
  return out;
}

export interface Facts { numbers: Set<string>; names: Set<string>; statuses: Set<DecisionClass> }
export const factsOf = (s: string): Facts => ({ numbers: numbersIn(s), names: namesIn(s), statuses: statusesIn(s) });

export const sameSet = <T>(a: Set<T>, b: Set<T>) => a.size === b.size && [...a].every((x) => b.has(x));

export function tokens(s: string): Set<string> {
  return new Set(normalizeArabic(s).split(/[^ء-ي0-9]+/).filter((t) => t.length > 1));
}
export function jaccard(a: Set<string>, b: Set<string>): number {
  if (!a.size && !b.size) return 1;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / (a.size + b.size - inter);
}
