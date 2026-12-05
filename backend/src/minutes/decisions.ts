import type { DecisionClass } from '@jli/shared';
import { splitSentences, statusesIn } from './arabic';

/**
 * Pulls the decisions out of an approved detailed minute: every line under the "القرارات" heading.
 * The first status cue in the sentence classifies it; a decision with no cue counts as approved, because it
 * was recorded as a decision and nobody deferred, rejected or withdrew it.
 */
export function extractDecisions(detailed: string): { text: string; status: DecisionClass }[] {
  const out: { text: string; status: DecisionClass }[] = [];
  let inSection = false;
  for (const line of detailed.split('\n').map((l) => l.trim()).filter(Boolean)) {
    if (/^(أولاً|ثانياً|ثالثاً|رابعاً|خامساً)/.test(line)) { inSection = /القرارات/.test(line); continue; }
    if (!inSection || /^لا توجد/.test(line)) continue;
    for (const s of splitSentences(line)) {
      const st = [...statusesIn(s)];
      out.push({ text: s, status: st[0] ?? 'approved' });
    }
  }
  return out;
}
