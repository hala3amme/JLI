import { DecisionClass } from '@jli/shared';
import { normalizeArabic, splitSentences, statusesIn, tokens } from '../arabic';

export const AI_PROVIDER = 'AI_PROVIDER';

export interface DecisionDraft { text: string; status: DecisionClass }
export interface MinuteDraft { detailed: string; decisions: DecisionDraft[] }

/**
 * Everything the minutes pipeline needs from an AI. Gemini, Whisper + an LLM, or any other engine is one more class
 * implementing this. The choice between a cloud service and a self-hosted model is the client's (plan, open question 1).
 */
export interface AiProvider {
  readonly name: string;
  /** Agent 1: speech to text (audio is already 16 kHz mono). */
  transcribe(audio: Buffer, filename: string): Promise<string>;
  /** Agent 1: text from a PDF (including scans, via OCR). */
  extractPdf(pdf: Buffer, filename: string): Promise<string>;
  /** Agent 1: remove fillers and side chatter, return words it is unsure of. */
  purify(text: string): Promise<{ text: string; uncertain: string[] }>;
  /** Agent 4: advisory first look at task evidence. A human always decides whether the task is closed. */
  precheckEvidence(task: { title: string }, evidence: string): Promise<string>;
  /** Agent 2: structured detailed minute from the locked transcript. */
  generateMinute(transcript: string, meta: { committeeName: string; title: string; date: string }): Promise<MinuteDraft>;
}

const FILLERS = /(^|\s)(اه|آه|امم|ام|هم|يعني|طيب|يا جماعه|يا جماعة)(?=\s|[،.]|$)/g;

/**
 * Deterministic engine used until a real model is chosen. It does real work on text sources (clean-up, sectioning,
 * decision spotting) but cannot transcribe audio or read scanned PDFs, and says so instead of inventing text.
 */
export class RuleBasedProvider implements AiProvider {
  readonly name = 'rule-based';

  async transcribe(_audio: Buffer, filename: string): Promise<string> {
    return `[تفريغ الملف الصوتي «${filename}» يحتاج ربط مزوّد ذكاء اصطناعي. هذا نص بديل لأغراض التجربة فقط.]`;
  }

  async extractPdf(_pdf: Buffer, filename: string): Promise<string> {
    return `[استخراج نص الملف «${filename}» يحتاج ربط مزوّد ذكاء اصطناعي.]`;
  }

  async purify(text: string) {
    const kept: string[] = [];
    let prev = '';
    for (const line of text.split('\n')) {
      const cleaned = line.replace(FILLERS, ' ').replace(/\b(\S+)(\s+\1\b)+/g, '$1').replace(/\s{2,}/g, ' ').trim();
      if (!cleaned) continue;
      if (normalizeArabic(cleaned) === normalizeArabic(prev)) continue;
      kept.push(cleaned);
      prev = cleaned;
    }
    const uncertain = [...new Set(text.match(/\[[^\]]*؟\]|\(\?\)/g) ?? [])];
    return { text: kept.join('\n'), uncertain };
  }

  async precheckEvidence(task: { title: string }, evidence: string): Promise<string> {
    const taskWords = [...tokens(task.title)];
    const ev = tokens(evidence);
    const shared = taskWords.filter((w) => ev.has(w));
    const related = taskWords.length === 0 || shared.length / taskWords.length >= 0.34;
    return related
      ? `فحص أولي: الدليل (${ev.size} كلمة مميزة) يتقاطع مع عنوان المهمة في: ${shared.join('، ') || 'لا شيء'}. القرار النهائي للمراجع البشري.`
      : 'فحص أولي: لا يظهر في الدليل ما يربطه بعنوان المهمة بوضوح. يُنصح بطلب توضيح من المسؤول. القرار النهائي للمراجع البشري.';
  }

  async generateMinute(transcript: string, meta: { committeeName: string; title: string; date: string }): Promise<MinuteDraft> {
    const sentences = splitSentences(transcript);
    const decisions: DecisionDraft[] = [];
    const discussion: string[] = [];
    const tasks: string[] = [];
    for (const s of sentences) {
      const st = statusesIn(s);
      if (st.size) decisions.push({ text: s, status: [...st][0] });
      else if (/(^|\s)(كلف|كلفت|يكلف|تكليف|يتولي|تتولي|سيقوم|مسوول|مسؤول|المسوول|المسؤول|المسؤوليه)/.test(normalizeArabic(s))) tasks.push(s);
      else discussion.push(s);
    }
    const end = (s: string) => (/[.؟?!]$/.test(s) ? s : `${s}.`);
    const lines = [
      'المحضر الموسّع',
      `اللجنة: ${meta.committeeName}`,
      `الاجتماع: ${meta.title}`,
      `التاريخ: ${meta.date}`,
      'أولاً: الحضور والبيانات',
      'يُستكمل الحضور من قائمة الحضور المرفقة.',
      'ثانياً: ملخص النقاشات',
      ...(discussion.length ? discussion.map(end) : ['لا توجد نقاشات مسجلة.']),
      'ثالثاً: القرارات',
      ...(decisions.length ? decisions.map((d) => end(d.text)) : ['لا توجد قرارات مسجلة.']),
      'رابعاً: المهام التنفيذية',
      ...(tasks.length ? tasks.map(end) : ['لا توجد مهام مسجلة.']),
    ];
    return { detailed: lines.join('\n'), decisions };
  }
}

/** Summary that can never disagree with the detailed minute: it is cut from it, decisions copied verbatim. */
export function summarize(detailed: string): string {
  const lines = detailed.split('\n').map((l) => l.trim()).filter(Boolean);
  const header = lines.filter((l) => /^(اللجنة|الاجتماع|التاريخ):/.test(l));
  const sections: { title: string; body: string[] }[] = [];
  for (const l of lines) {
    if (/^(أولاً|ثانياً|ثالثاً|رابعاً|خامساً)/.test(l)) sections.push({ title: l, body: [] });
    else if (sections.length) sections[sections.length - 1].body.push(l);
  }
  const out = ['المحضر المختصر', ...header];
  for (const s of sections) {
    out.push(s.title);
    const isList = /القرارات|المهام/.test(s.title);
    out.push(...(isList ? s.body : s.body.slice(0, 1)));
  }
  return out.join('\n');
}
