import { jaccard, normalizeArabic, splitSentences, statusesIn, tokens } from '../minutes/arabic';

const TASK_CUE = /(^|\s)(كلف|كلفت|يكلف|تكليف|يتولي|تتولي|سيقوم|مسوول|مسؤول|المسوول|المسؤول)/;

export interface Quality { sentences: number; decisionSentences: number; taskSentences: number; dispersion: number; resolution: number }

/**
 * Anonymous meeting indicators from the locked transcript (agent 6). No names are involved.
 * Resolution: share of sentences that ended in a decision or an assignment. Dispersion: share of sentences that
 * share almost no vocabulary with any other sentence, i.e. talk that wandered. Both are heuristics, shown as such.
 */
export function meetingQuality(transcript: string): Quality {
  const sentences = splitSentences(transcript).filter((s) => tokens(s).size > 0);
  const n = sentences.length;
  if (!n) return { sentences: 0, decisionSentences: 0, taskSentences: 0, dispersion: 0, resolution: 0 };
  const decision = sentences.filter((s) => statusesIn(s).size > 0).length;
  const task = sentences.filter((s) => statusesIn(s).size === 0 && TASK_CUE.test(normalizeArabic(s))).length;
  const toks = sentences.map(tokens);
  const isolated = toks.filter((t, i) => n > 1 && toks.every((o, j) => i === j || jaccard(t, o) < 0.08)).length;
  const pct = (x: number) => Math.round((x / n) * 1000) / 10;
  return { sentences: n, decisionSentences: decision, taskSentences: task, dispersion: pct(isolated), resolution: pct(decision + task) };
}

export interface Scenarios { conservative: number; balanced: number; optimistic: number }

/** Three target paths for the next meeting from the committee's own history: its floor, its average and its best. */
export function scenarios(history: number[]): Scenarios | null {
  if (!history.length) return null;
  const round = (x: number) => Math.round(x * 10) / 10;
  const avg = history.reduce((a, b) => a + b, 0) / history.length;
  return { conservative: round(Math.min(...history)), balanced: round(avg), optimistic: round(Math.max(...history)) };
}

export function recommendation(committeeName: string, latest: number, sc: Scenarios): string {
  const gap = Math.round((sc.balanced - latest) * 10) / 10;
  if (gap > 0) return `اللجنة (${committeeName}): آخر اجتماع بلغ حسمه ${latest}٪ وهو دون متوسطها ${sc.balanced}٪. المسار المتوازن: ختم كل بند بقرار أو تكليف صريح قبل الانتقال لغيره، لرفع الحسم بنحو ${gap} نقطة.`;
  if (latest >= sc.optimistic) return `اللجنة (${committeeName}): آخر اجتماع هو الأعلى حسماً في سجلها (${latest}٪). المسار المتفائل هو الحفاظ على هذا المستوى.`;
  return `اللجنة (${committeeName}): أداء الحسم (${latest}٪) ضمن متوسطها (${sc.balanced}٪). للتقدم نحو المسار المتفائل (${sc.optimistic}٪) حدّدوا مسؤولاً وموعداً لكل قرار أثناء الاجتماع.`;
}
