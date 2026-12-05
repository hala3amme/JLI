import { Facts, factsOf, jaccard, namesIn, normalizeArabic, numbersIn, sameSet, splitSentences, statusesIn, tokens } from './arabic';

export interface FlagDraft {
  category: 'number' | 'status' | 'name';
  originalText: string | null;
  editedText: string;
  detail: string;
}

const MATCH_THRESHOLD = 0.3;

/**
 * The AI Fidelity Guard (spec 3.3). A reworded sentence passes. A sentence is flagged when it changes a number,
 * a named person or a decision status compared with the AI draft, or introduces a fact the locked transcript
 * never contained. Pure and deterministic, so the same edit always gets the same verdict.
 */
export function runFidelityGuard(lockedTranscript: string, baselineMinute: string, editedMinute: string): FlagDraft[] {
  const transcriptFacts: Facts = factsOf(lockedTranscript);
  const base = splitSentences(baselineMinute);
  const baseNormList = base.map(normalizeArabic);
  const baseTokens = base.map(tokens);
  const flags: FlagDraft[] = [];
  let cursor = 0; // where the next sentence is expected in the draft; breaks ties between similar sentences

  for (const sentence of splitSentences(editedMinute)) {
    const exact = baseNormList.indexOf(normalizeArabic(sentence), Math.max(0, cursor - 1));
    if (exact >= 0 || baseNormList.includes(normalizeArabic(sentence))) { // untouched
      cursor = (exact >= 0 ? exact : baseNormList.indexOf(normalizeArabic(sentence))) + 1;
      continue;
    }
    const t = tokens(sentence);
    let best = -1;
    let bestScore = 0;
    baseTokens.forEach((bt, i) => {
      const j = jaccard(t, bt) - 0.01 * Math.abs(i - cursor);
      if (j > bestScore) { bestScore = j; best = i; }
    });
    if (best >= 0) cursor = best + 1;
    const original = best >= 0 && jaccard(t, baseTokens[best]) >= MATCH_THRESHOLD ? base[best] : null;
    const e = factsOf(sentence);
    const o = original ? factsOf(original) : null;

    const add = (category: FlagDraft['category'], detail: string) => flags.push({ category, originalText: original, editedText: sentence, detail });

    const newNumbers = [...e.numbers].filter((n) => !transcriptFacts.numbers.has(n));
    if (newNumbers.length) add('number', `رقم غير وارد في الترانسكريبت: ${newNumbers.join('، ')}`);
    else if (o && !sameSet(e.numbers, o.numbers)) add('number', 'تغيّر الرقم أو الموعد عن المسودة المولّدة');

    const newNames = [...e.names].filter((n) => !transcriptFacts.names.has(n));
    if (newNames.length) add('name', `اسم مسؤول غير وارد في الترانسكريبت: ${newNames.join('، ')}`);
    else if (o && !sameSet(e.names, o.names)) add('name', 'تغيّر اسم المسؤول عن المسودة المولّدة');

    if (o && e.statuses.size && !sameSet(e.statuses, o.statuses)) {
      add('status', `تغيّرت حالة القرار من (${[...o.statuses].join('، ') || 'بلا حالة'}) إلى (${[...e.statuses].join('، ')})`);
    } else if (!o && e.statuses.size && ![...e.statuses].every((s) => transcriptFacts.statuses.has(s))) {
      add('status', 'حالة قرار غير واردة في الترانسكريبت');
    }
  }
  return flags;
}

// Re-exported so callers (and tests) can reason about single sentences.
export { namesIn, numbersIn, statusesIn };
