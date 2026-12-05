import { factsOf, jaccard, namesIn, normalizeArabic, numbersIn, sameSet, splitSentences, statusesIn, tokens } from '../src/minutes/arabic';
import { runFidelityGuard } from '../src/minutes/fidelity';
import { RuleBasedProvider, summarize } from '../src/minutes/ai/ai.provider';

describe('arabic helpers', () => {
  it('normalizes digits, diacritics, alef, ya and ta marbuta', () => {
    expect(normalizeArabic('اجتماع  ١٢٣ و۴۵۶')).toBe('اجتماع 123 و456');
    expect(normalizeArabic('أَحمد إبراهيم آمنة')).toBe('احمد ابراهيم امنه');
    expect(normalizeArabic('مدرسة على')).toBe('مدرسه علي');
    expect(normalizeArabic('كـــلمة')).toBe('كلمه');
  });

  it('splits sentences on full stops, question marks and new lines', () => {
    expect(splitSentences('الاولى. الثانية؟ الثالثة!\nعنوان بلا نقطة\n\nالاخيرة.')).toEqual(['الاولى.', 'الثانية؟', 'الثالثة!', 'عنوان بلا نقطة', 'الاخيرة.']);
    expect(splitSentences('   ')).toEqual([]);
  });

  it('reads numbers in either digit system', () => {
    expect([...numbersIn('الميزانية ٥٠٠ دينار و 1,200 عضو و 3.5 بالمئة')].sort()).toEqual(['1200', '3.5', '500']);
    expect(numbersIn('بلا ارقام').size).toBe(0);
  });

  it('spots decision statuses, including prefixed and inflected forms', () => {
    expect([...statusesIn('تقرر اعتماد الخطة')]).toEqual(['approved']);
    expect([...statusesIn('تم تأجيل البند')]).toEqual(['deferred']);
    expect([...statusesIn('رفض المجلس المقترح')]).toEqual(['rejected']);
    expect([...statusesIn('وسحب الطلب')]).toEqual(['withdrawn']);
    expect(statusesIn('ناقش الأعضاء الموضوع').size).toBe(0);
  });

  it('finds titled names only', () => {
    expect([...namesIn('كلف الأستاذ خالد محمود المهندسة سارة بالمتابعة')].sort()).toEqual(['خالد محمود', 'ساره'].sort());
    expect(namesIn('تحدث خالد').size).toBe(0);
  });

  it('compares sets and token overlap', () => {
    expect(sameSet(new Set([1, 2]), new Set([2, 1]))).toBe(true);
    expect(sameSet(new Set([1]), new Set([1, 2]))).toBe(false);
    expect(jaccard(tokens('اعتماد الميزانية السنوية'), tokens('اعتماد الميزانية'))).toBeCloseTo(2 / 3);
    expect(jaccard(new Set(), new Set())).toBe(1);
    expect(jaccard(tokens('اولا'), tokens('ثانيا'))).toBe(0);
    expect(factsOf('اعتماد ٥ دنانير').numbers.has('5')).toBe(true);
  });
});

const TRANSCRIPT = [
  'ناقش الأعضاء خطة الحملة وتكلفتها 500 دينار.',
  'تقرر اعتماد الخطة الاولى.',
  'تم تأجيل بند الشراكات.',
  'كلف الأستاذ خالد محمود بمتابعة الموردين.',
].join('\n');
const BASE = [
  'المحضر الموسّع',
  'ثانياً: ملخص النقاشات',
  'ناقش الأعضاء خطة الحملة وتكلفتها 500 دينار.',
  'ثالثاً: القرارات',
  'تقرر اعتماد الخطة الاولى.',
  'تم تأجيل بند الشراكات.',
  'رابعاً: المهام التنفيذية',
  'كلف الأستاذ خالد محمود بمتابعة الموردين.',
].join('\n');

describe('Fidelity Guard', () => {
  it('passes an untouched minute and pure rewording', () => {
    expect(runFidelityGuard(TRANSCRIPT, BASE, BASE)).toEqual([]);
    const reworded = BASE.replace('ناقش الأعضاء خطة الحملة وتكلفتها 500 دينار.', 'استعرض الأعضاء خطة الحملة وتكلفتها المقدرة 500 دينار.');
    expect(runFidelityGuard(TRANSCRIPT, BASE, reworded)).toEqual([]);
  });

  it('accepts changes that only use numbers and wording already in the transcript', () => {
    const edited = BASE.replace('تم تأجيل بند الشراكات.', 'تم تأجيل بند الشراكات إلى جلسة لاحقة.');
    expect(runFidelityGuard(TRANSCRIPT, BASE, edited)).toEqual([]);
  });

  it('flags a number the transcript never mentioned', () => {
    const flags = runFidelityGuard(TRANSCRIPT, BASE, BASE.replace('500 دينار', '900 دينار'));
    expect(flags).toHaveLength(1);
    expect(flags[0]).toMatchObject({ category: 'number', originalText: expect.stringContaining('500') });
    expect(flags[0].detail).toContain('900');
  });

  it('flags a number swapped for another that exists elsewhere in the transcript', () => {
    const t = `${TRANSCRIPT}\nحضر 40 عضواً.`;
    const flags = runFidelityGuard(t, BASE, BASE.replace('500 دينار', '40 دينار'));
    expect(flags.map((f) => f.category)).toContain('number');
  });

  it('flags a changed decision status', () => {
    const flags = runFidelityGuard(TRANSCRIPT, BASE, BASE.replace('تم تأجيل بند الشراكات.', 'تقرر اعتماد بند الشراكات.'));
    expect(flags).toHaveLength(1);
    expect(flags[0].category).toBe('status');
    expect(flags[0].originalText).toBe('تم تأجيل بند الشراكات.');
  });

  it('flags a changed or invented responsible person', () => {
    const swapped = runFidelityGuard(TRANSCRIPT, BASE, BASE.replace('خالد محمود', 'عمر حسن'));
    expect(swapped[0].category).toBe('name');
    const same = runFidelityGuard(TRANSCRIPT, BASE, BASE.replace('بمتابعة الموردين', 'بمتابعة جميع الموردين'));
    expect(same).toEqual([]);
  });

  it('flags a wholly new sentence that adds an unknown fact, but not one that adds none', () => {
    expect(runFidelityGuard(TRANSCRIPT, BASE, `${BASE}\nتعهد الأستاذ يوسف علي بدفع 70 دينارا.`).map((f) => f.category).sort()).toEqual(['name', 'number']);
    expect(runFidelityGuard(TRANSCRIPT, BASE, `${BASE}\nرفعت الجلسة بعد انتهاء جدول الاعمال.`)).toEqual([]);
    const f = runFidelityGuard(TRANSCRIPT, BASE, `${BASE}\nتقرر رفض بند جديد تماما.`);
    expect(f[0]).toMatchObject({ category: 'status', originalText: null });
  });

  it('treats Arabic-Indic digits like Western ones', () => {
    const edited = BASE.replace('500 دينار', '٥٠٠ دينار');
    expect(runFidelityGuard(TRANSCRIPT, BASE, edited)).toEqual([]);
  });
});

describe('rule-based provider', () => {
  const ai = new RuleBasedProvider();

  it('is honest about audio and scans it cannot read', async () => {
    expect(await ai.transcribe(Buffer.from('x'), 'a.m4a')).toMatch(/مزوّد ذكاء اصطناعي/);
    expect(await ai.extractPdf(Buffer.from('x'), 'a.pdf')).toMatch(/مزوّد ذكاء اصطناعي/);
    expect(ai.name).toBe('rule-based');
  });

  it('removes fillers, repeats and duplicate lines, and lists uncertain words', async () => {
    const r = await ai.purify('يعني طيب نبدأ نبدأ الاجتماع\nامم نبدأ الاجتماع\n\nنبدأ الاجتماع\nقال [خالد؟] كلاما');
    expect(r.text).not.toMatch(/يعني|طيب|امم/);
    expect(r.text.split('\n').filter((l) => l.includes('نبدأ الاجتماع')).length).toBeLessThanOrEqual(2);
    expect(r.uncertain).toEqual(['[خالد؟]']);
    expect((await ai.purify('نص نظيف')).uncertain).toEqual([]);
  });

  it('builds a sectioned minute, classifying decisions and tasks', async () => {
    const d = await ai.generateMinute(TRANSCRIPT, { committeeName: 'لجنة التنظيم', title: 'اجتماع', date: '2026-12-01' });
    expect(d.detailed).toContain('ثالثاً: القرارات');
    expect(d.decisions.map((x) => x.status).sort()).toEqual(['approved', 'deferred']);
    const sections = d.detailed.split('\n');
    expect(sections[sections.indexOf('رابعاً: المهام التنفيذية') + 1]).toContain('خالد محمود');
    const empty = await ai.generateMinute('جملة بلا قرار', { committeeName: 'x', title: 't', date: 'd' });
    expect(empty.detailed).toContain('لا توجد قرارات مسجلة.');
    expect(empty.detailed).toContain('لا توجد مهام مسجلة.');
    const noDisc = await ai.generateMinute('تقرر اعتماد البند.', { committeeName: 'x', title: 't', date: 'd' });
    expect(noDisc.detailed).toContain('لا توجد نقاشات مسجلة.');
  });
});

describe('summary', () => {
  it('copies every decision and task verbatim and shortens discussion to one line', () => {
    const s = summarize(BASE);
    expect(s).toContain('المحضر المختصر');
    expect(s).toContain('تقرر اعتماد الخطة الاولى.');
    expect(s).toContain('تم تأجيل بند الشراكات.');
    expect(s).toContain('كلف الأستاذ خالد محمود بمتابعة الموردين.');
    expect(summarize('نص بلا اقسام')).toBe('المحضر المختصر');
  });

  it('changes when the minute changes, so the two can never disagree', () => {
    expect(summarize(BASE.replace('تم تأجيل بند الشراكات.', 'تقرر اعتماد الشراكات.'))).toContain('تقرر اعتماد الشراكات.');
  });
});
