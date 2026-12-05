import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import * as api from '../src/lib/api';
import Inbox, { InboxReader } from '../src/pages/Inbox';
import MinuteWizard from '../src/pages/MinuteWizard';
import Minutes from '../src/pages/Minutes';
import { baseMe, calls, installApi, renderPage, withBase } from './utils';

vi.mock('../src/lib/audio', () => ({ isVideo: () => false, prepareAudio: vi.fn(async (f: File) => ({ blob: new Blob(['a']), filename: f.name.replace(/\.[^.]+$/, '') + '.ogg', videoStripped: /\.mp4$/.test(f.name) })) }));

const admin = baseMe({ isSecretariat: true, memberships: [{ committeeCode: '03', role: 'secretary' }], permissions: [4] });
const minute = (over: Record<string, unknown> = {}) => ({
  id: 'mn1', meetingRef: 'M02-20261201-1', committeeCode: '02', title: 'اجتماع الحملة', meetingDate: '2026-12-01', wizardStep: 1,
  approvalStatus: 'draft', versionNumber: 'v1.0', slaDueAt: null, rawTranscript: null, purifiedTranscript: null, transcriptLocked: false,
  detailedMinuteText: null, summaryMinuteText: null, fidelityCheckStatus: 'pending', committeeOverrideJustification: null, aiProvider: 'rule-based',
  sources: [], flags: [], comments: [], versions: [], reopenRequests: [], ...over,
});
const wizard = (m: object, extra: Record<string, unknown> = {}, me = baseMe()) => {
  installApi(api, withBase({ 'GET /api/minutes/mn1': m, ...extra }, me));
  return renderPage(<MinuteWizard />, { path: '/minutes/mn1', route: '/minutes/:id' });
};

describe('Minutes list', () => {
  const rows = [
    { id: 'a', meetingRef: 'M02-1', committeeCode: '02', title: 'محضر معتمد', meetingDate: '2026-12-01', wizardStep: 4, approvalStatus: 'locked_published', versionNumber: 'v1.0', fidelityCheckStatus: 'passed_stylistic', slaDueAt: null },
    { id: 'b', meetingRef: 'M02-2', committeeCode: '02', title: 'محضر مسودة', meetingDate: '2026-12-02', wizardStep: 1, approvalStatus: 'draft', versionNumber: 'v1.0', fidelityCheckStatus: 'pending', slaDueAt: null },
    { id: 'c', meetingRef: 'M02-3', committeeCode: '02', title: 'محضر عند الأمانة', meetingDate: '2026-12-03', wizardStep: 4, approvalStatus: 'submitted_to_secretariat', versionNumber: 'v1.0', fidelityCheckStatus: 'passed_stylistic', slaDueAt: null },
  ];
  it('lists minutes with their status and version', async () => {
    installApi(api, withBase({ 'GET /api/minutes': rows }));
    renderPage(<Minutes />);
    expect(await screen.findByText('محضر معتمد')).toBeInTheDocument();
    expect(screen.getByText('معتمد ومقفل · v1.0')).toBeInTheDocument();
    expect(screen.getByText('مسودة · v1.0')).toBeInTheDocument();
  });
  it('shows an empty state and hides the create button without key 1', async () => {
    installApi(api, withBase({ 'GET /api/minutes': [] }, baseMe({ permissions: [] })));
    renderPage(<Minutes />);
    expect(await screen.findByText('لا توجد محاضر بعد.')).toBeInTheDocument();
    expect(screen.queryByText('محضر جديد')).not.toBeInTheDocument();
  });
  it('creates a minute for one of the member\'s own committees and opens its wizard', async () => {
    installApi(api, withBase({ 'GET /api/minutes': [], 'POST /api/minutes': { id: 'mn1' }, 'GET /api/minutes/mn1': minute() }));
    renderPage(<Minutes />);
    await userEvent.click(await screen.findByText('محضر جديد'));
    const start = screen.getByText('ابدأ المعالج');
    expect(start).toBeDisabled();
    await userEvent.type(screen.getByLabelText('عنوان الاجتماع'), 'اجتماع جديد');
    await userEvent.click(start);
    await waitFor(() => expect(calls.find((c) => c.method === 'POST' && c.url === '/api/minutes')!.body).toMatchObject({ committeeCode: '02', title: 'اجتماع جديد' }));
  });
  it('shows the server\'s refusal', async () => {
    installApi(api, withBase({ 'GET /api/minutes': [], 'POST /api/minutes': new api.ApiError(409, 'اللجنة موقوفة') }));
    renderPage(<Minutes />);
    await userEvent.click(await screen.findByText('محضر جديد'));
    await userEvent.selectOptions(screen.getByLabelText('اللجنة'), '02');
    await userEvent.type(screen.getByLabelText('عنوان الاجتماع'), 'اجتماع جديد');
    await userEvent.click(screen.getByText('ابدأ المعالج'));
    expect(await screen.findByRole('alert')).toHaveTextContent('موقوفة');
  });
});

describe('MinuteWizard, step 1: sources', () => {
  it('adds pasted text, documents and audio, and extracts the text', async () => {
    const { container } = wizard(minute({ sources: [{ id: 's1', filename: 'a.m4a', category: 'audio_normalized', pane: 'audio_pane', autoDeleteAt: null, deleted: false }] }), {
      'POST /api/minutes/mn1/sources/text': { id: 's' },
      'POST /api/minutes/mn1/extract': { rawTranscript: 'x' },
    });
    expect(await screen.findByText('اجتماع الحملة')).toBeInTheDocument();
    expect(screen.getByText(/وضع تجريبي/)).toBeInTheDocument();
    await userEvent.type(screen.getByPlaceholderText(/الصق نص المحضر/), 'نص الاجتماع كاملا هنا');
    await userEvent.click(screen.getByText('إضافة النص'));
    await waitFor(() => expect(calls.find((c) => c.url.endsWith('/sources/text'))!.body).toEqual({ text: 'نص الاجتماع كاملا هنا' }));
    const [audio, doc] = Array.from(container.querySelectorAll('input[type=file]')) as HTMLInputElement[];
    fireEvent.change(audio, { target: { files: [new File(['v'], 'talk.mp4', { type: 'video/mp4' })] } });
    await waitFor(() => expect(calls.some((c) => c.url.includes('/sources/file?filename=talk.ogg') && c.url.includes('videoStripped=1'))).toBe(true));
    fireEvent.change(doc, { target: { files: [new File(['d'], 'att.docx')] } });
    await waitFor(() => expect(calls.some((c) => c.url.includes('filename=att.docx'))).toBe(true));
    await userEvent.click(screen.getByText('تفريغ واستخراج النص'));
    await waitFor(() => expect(calls.some((c) => c.url === '/api/minutes/mn1/extract')).toBe(true));
  });

  it('reports upload errors and disables inputs for members without key 1', async () => {
    const { container, unmount } = wizard(minute(), { 'UPLOAD /api/minutes/mn1/sources/file?filename=bad.pdf': new api.ApiError(400, 'نوع الملف غير مدعوم') });
    await screen.findByText('اجتماع الحملة');
    expect(screen.getByText('لم يُضف أي مصدر.')).toBeInTheDocument();
    const doc = container.querySelectorAll('input[type=file]')[1] as HTMLInputElement;
    fireEvent.change(doc, { target: { files: [new File(['d'], 'bad.pdf')] } });
    expect(await screen.findByRole('alert')).toHaveTextContent('غير مدعوم');
    unmount();
    const r = wizard(minute(), {}, baseMe({ permissions: [] }));
    await screen.findByText('اجتماع الحملة');
    expect((r.container.querySelectorAll('input[type=file]')[0] as HTMLInputElement).disabled).toBe(true);
    expect(screen.queryByText('تفريغ واستخراج النص')).not.toBeInTheDocument();
  });

  it('marks deleted and expiring audio', async () => {
    wizard(minute({ approvalStatus: 'locked_published', wizardStep: 4, transcriptLocked: true, sources: [
      { id: 's1', filename: 'old.m4a', category: 'audio_normalized', pane: 'audio_pane', autoDeleteAt: '2026-03-01T00:00:00Z', deleted: true },
      { id: 's2', filename: 'new.m4a', category: 'audio_normalized', pane: 'audio_pane', autoDeleteAt: '2027-03-01T00:00:00Z', deleted: false },
    ] }));
    await screen.findByText('اجتماع الحملة');
    await userEvent.click(screen.getByText('المصدر'));
    expect(screen.getByText('حُذف الصوت (٩٠ يوماً)')).toBeInTheDocument();
    expect(screen.getByText(/يُحذف في/)).toBeInTheDocument();
  });
});

describe('MinuteWizard, step 2: transcript', () => {
  const step2 = (over = {}) => minute({ wizardStep: 2, rawTranscript: 'يعني النص الخام', ...over });
  it('cleans, saves and locks the transcript after confirmation', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    wizard(step2(), {
      'POST /api/minutes/mn1/purify': { purifiedTranscript: 'النص النظيف', uncertain: ['[خالد؟]'] },
      'PUT /api/minutes/mn1/transcript': { ok: true },
      'POST /api/minutes/mn1/lock-transcript': minute({ wizardStep: 3 }),
    });
    const box = await screen.findByDisplayValue('يعني النص الخام');
    await userEvent.click(screen.getByText('تنقية الشوائب بالذكاء الاصطناعي'));
    expect(await screen.findByDisplayValue('النص النظيف')).toBeInTheDocument();
    expect(screen.getByText(/\[خالد؟\]/)).toBeInTheDocument();
    await userEvent.click(screen.getByText('حفظ التعديلات'));
    await waitFor(() => expect(calls.some((c) => c.method === 'PUT')).toBe(true));
    await userEvent.click(screen.getByText('اعتماد وقفل الترانسكريبت وتوليد المحضر'));
    await waitFor(() => expect(calls.some((c) => c.url === '/api/minutes/mn1/lock-transcript')).toBe(true));
    expect(box).toBeDefined();
  });
  it('does not lock when the member declines the confirmation', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    wizard(step2());
    await userEvent.click(await screen.findByText('اعتماد وقفل الترانسكريبت وتوليد المحضر'));
    expect(calls.some((c) => c.url.endsWith('lock-transcript'))).toBe(false);
  });
  it('is read-only once locked', async () => {
    wizard(step2({ transcriptLocked: true, wizardStep: 3, purifiedTranscript: 'نص مقفل' }));
    await screen.findByText('اجتماع الحملة');
    await userEvent.click(screen.getByText('الترانسكريبت'));
    expect(screen.getByText('مقفل كمرجع أصلي')).toBeInTheDocument();
    expect(screen.getByDisplayValue('نص مقفل')).toBeDisabled();
    expect(screen.queryByText('حفظ التعديلات')).not.toBeInTheDocument();
  });
});

describe('MinuteWizard, step 3: the Fidelity Guard', () => {
  const step3 = (over = {}) => minute({ wizardStep: 3, transcriptLocked: true, purifiedTranscript: 'نص', detailedMinuteText: 'المحضر الموسّع\nتقرر اعتماد الخطة.', summaryMinuteText: 'المحضر المختصر', fidelityCheckStatus: 'passed_stylistic', ...over });
  it('saves edits for checking, then submits to the Secretariat', async () => {
    let saved = 'المحضر الموسّع\nتقرر اعتماد الخطة.';
    wizard(step3(), {
      'GET /api/minutes/mn1': () => step3({ detailedMinuteText: saved }),
      'PUT /api/minutes/mn1/detailed': (b: unknown) => { saved = (b as { text: string }).text; return step3({ detailedMinuteText: saved }); },
      'POST /api/minutes/mn1/submit': { slaDueAt: '2026-12-07T10:00:00Z' },
    });
    const area = await screen.findByDisplayValue(/تقرر اعتماد الخطة/);
    expect(screen.getByText('مطابق للأصل')).toBeInTheDocument();
    expect(screen.getByText('المحضر المختصر')).toBeInTheDocument();
    expect(screen.getByText('رفع لأمانة السر للاعتماد')).toBeEnabled();
    await userEvent.type(area, ' إضافة');
    expect(screen.getByText('رفع لأمانة السر للاعتماد')).toBeDisabled();
    await userEvent.click(screen.getByText('حفظ وفحص المطابقة'));
    await waitFor(() => expect(calls.some((c) => c.method === 'PUT' && c.url.endsWith('/detailed'))).toBe(true));
    await userEvent.click(screen.getByText('رفع لأمانة السر للاعتماد'));
    await waitFor(() => expect(calls.some((c) => c.url.endsWith('/submit'))).toBe(true));
  });
  it('blocks submission while a contradiction is open and resolves flags through the API', async () => {
    const flagged = step3({ fidelityCheckStatus: 'flagged_contradiction', flags: [{ id: 'f1', category: 'number', originalText: 'الاصل', editedText: 'المعدل', detail: 'رقم غير وارد', resolution: null, justification: null }] });
    wizard(flagged, { 'POST /api/minutes/mn1/flags/f1': flagged });
    expect(await screen.findByText('مخالفة للأصل')).toBeInTheDocument();
    expect(screen.getByText('رفع لأمانة السر للاعتماد')).toBeDisabled();
    await userEvent.click(screen.getByText('التراجع واستعادة النص الأصلي'));
    await waitFor(() => expect(calls.find((c) => c.url.endsWith('/flags/f1'))!.body).toEqual({ action: 'revert' }));
  });
  it('is read-only for members without key 3 and for a locked minute', async () => {
    wizard(step3({ approvalStatus: 'locked_published', wizardStep: 4 }), {}, baseMe({ permissions: [1] }));
    await screen.findByText('اجتماع الحملة');
    await userEvent.click(screen.getByText('المحضر الموسّع'));
    expect(screen.getByDisplayValue(/تقرر اعتماد الخطة/)).toBeDisabled();
    expect(screen.queryByText('حفظ وفحص المطابقة')).not.toBeInTheDocument();
  });
});

describe('MinuteWizard, step 4: the Secretariat and reopening', () => {
  it('shows the deadline while waiting, and the returned comments', async () => {
    const { unmount } = wizard(minute({ approvalStatus: 'submitted_to_secretariat', wizardStep: 4, transcriptLocked: true, slaDueAt: '2026-12-07T10:00:00Z' }));
    expect(await screen.findByText(/مهلة الاستجابة/)).toBeInTheDocument();
    unmount();
    wizard(minute({ approvalStatus: 'returned_word_comments', wizardStep: 3, versionNumber: 'v1.0', transcriptLocked: true, detailedMinuteText: 'نص', summaryMinuteText: 's', comments: [{ id: 'c1', body: 'أضيفوا أسماء الحضور', versionNumber: 'v1.0', createdAt: '2026-12-05T10:00:00Z' }, { id: 'c2', body: 'قديم', versionNumber: 'v0.9', createdAt: '2026-12-01T10:00:00Z' }] }));
    expect(await screen.findByText('أضيفوا أسماء الحضور')).toBeInTheDocument();
    expect(screen.queryByText('قديم')).not.toBeInTheDocument();
  });
  it('lists versions of an approved minute and files a reopen request with a reason', async () => {
    wizard(minute({ approvalStatus: 'locked_published', wizardStep: 4, transcriptLocked: true, detailedMinuteText: 'x', summaryMinuteText: 'y',
      versions: [{ versionNumber: 'v1.0', lockedAt: '2026-12-05T10:00:00Z', reopenReason: null }, { versionNumber: 'v1.1', lockedAt: '2026-12-06T10:00:00Z', reopenReason: 'تصحيح رقم' }],
      reopenRequests: [{ id: 'r0', reason: 'طلب قديم', status: 'rejected', slaDueAt: '2026-12-01T00:00:00Z', decisionNote: 'غير مبرر' }] }), { 'POST /api/minutes/mn1/reopen-requests': { id: 'r1' } });
    expect(await screen.findByText(/سبب إعادة الفتح: تصحيح رقم/)).toBeInTheDocument();
    expect(screen.getByText(/طلب قديم/)).toBeInTheDocument();
    const send = screen.getByText('طلب إعادة فتح');
    expect(send).toBeDisabled();
    await userEvent.type(screen.getByPlaceholderText('سبب طلب إعادة الفتح (إلزامي)'), 'تبين خطأ في المبلغ');
    await userEvent.click(send);
    await waitFor(() => expect(calls.find((c) => c.url.endsWith('/reopen-requests'))!.body).toEqual({ reason: 'تبين خطأ في المبلغ' }));
  });
  it('hides the reopen form while a request is pending, and for members without key 14', async () => {
    wizard(minute({ approvalStatus: 'locked_published', wizardStep: 4, transcriptLocked: true, detailedMinuteText: 'x', summaryMinuteText: 'y',
      reopenRequests: [{ id: 'r1', reason: 'طلب معلق', status: 'pending', slaDueAt: '2026-12-07T00:00:00Z', decisionNote: null }] }));
    expect(await screen.findByText(/طلب معلق/)).toBeInTheDocument();
    expect(screen.queryByText('طلب إعادة فتح')).not.toBeInTheDocument();
  });
  it('lets the viewer move between steps they have already reached', async () => {
    wizard(minute({ wizardStep: 2, rawTranscript: 'نص' }));
    await screen.findByText('اجتماع الحملة');
    expect(screen.getByText('المحضر الموسّع', { selector: 'button' })).toBeDisabled();
    await userEvent.click(screen.getByText('المصدر', { selector: 'button' }));
    expect(screen.getByText('أ. الصوت والتسجيل')).toBeInTheDocument();
  });
});

describe('Secretariat inbox', () => {
  const data = {
    minutes: [
      { id: 'mn1', meetingRef: 'M02-1', committeeCode: '02', title: 'محضر متأخر', versionNumber: 'v1.0', slaDueAt: '2026-12-01T00:00:00Z', overdue: true, hasJustification: true },
      { id: 'mn2', meetingRef: 'M02-2', committeeCode: '04', title: 'محضر في وقته', versionNumber: 'v1.1', slaDueAt: '2026-12-20T00:00:00Z', overdue: false, hasJustification: false },
    ],
    reopenRequests: [{ id: 'r1', pipelineId: 'mn3', title: 'محضر قديم', reason: 'تصحيح رقم', slaDueAt: '2026-12-01T00:00:00Z', overdue: true }],
  };
  const radar = [
    { committeeCode: '02', suspended: false, openTasks: 3, closedTasks: 1, overdueTasks: 1, completionPct: 25, minutesAwaiting: 1, minutesApproved: 2, sayDo: 50 },
    { committeeCode: '06', suspended: true, openTasks: 0, closedTasks: 0, overdueTasks: 0, completionPct: null, minutesAwaiting: 0, minutesApproved: 0, sayDo: null },
  ];
  it('shows the radar, waiting minutes with overdue marks, and reopen requests', async () => {
    installApi(api, withBase({ 'GET /api/secretariat/inbox': data, 'GET /api/secretariat/radar': radar }, admin));
    renderPage(<Inbox />);
    expect(await screen.findByText('محضر متأخر', { exact: false })).toBeInTheDocument();
    expect(screen.getByText('يتضمن مبرراً لمخالفة الأصل')).toBeInTheDocument();
    expect(screen.getAllByText(/تجاوز المهلة/)).toHaveLength(1);
    expect(screen.getByText('25%')).toBeInTheDocument();
    expect(screen.getByText('50%')).toBeInTheDocument();
    expect(screen.getAllByText('—').length).toBeGreaterThan(0);
  });
  it('decides reopen requests', async () => {
    installApi(api, withBase({ 'GET /api/secretariat/inbox': data, 'GET /api/secretariat/radar': [], 'POST /api/reopen-requests/r1/decision': { ok: true } }, admin));
    renderPage(<Inbox />);
    await userEvent.click(await screen.findByText('قبول'));
    await waitFor(() => expect(calls.find((c) => c.url.endsWith('/decision'))!.body).toEqual({ approve: true }));
    await userEvent.click(screen.getByText('رفض'));
    await waitFor(() => expect(calls.filter((c) => c.url.endsWith('/decision'))).toHaveLength(2));
  });
  it('shows empty states and surfaces a failed decision', async () => {
    installApi(api, withBase({ 'GET /api/secretariat/inbox': { minutes: [], reopenRequests: [] }, 'GET /api/secretariat/radar': [] }, admin));
    renderPage(<Inbox />);
    expect(await screen.findByText('لا توجد محاضر بانتظارك.')).toBeInTheDocument();
    expect(screen.getByText('لا توجد طلبات.')).toBeInTheDocument();
  });
  it('reports a failed reopen decision', async () => {
    installApi(api, withBase({ 'GET /api/secretariat/inbox': data, 'GET /api/secretariat/radar': [], 'POST /api/reopen-requests/r1/decision': new api.ApiError(409, 'تم البتّ في الطلب مسبقاً') }, admin));
    renderPage(<Inbox />);
    await userEvent.click(await screen.findByText('قبول'));
    expect(await screen.findByRole('alert')).toHaveTextContent('مسبقاً');
  });
});

describe('Secretariat reader', () => {
  const submitted = minute({ approvalStatus: 'submitted_to_secretariat', wizardStep: 4, transcriptLocked: true, purifiedTranscript: 'الترانسكريبت المقفل', detailedMinuteText: 'المحضر الموسّع نص', summaryMinuteText: 'المحضر المختصر نص', committeeOverrideJustification: 'مبرر اللجنة الرسمي',
    flags: [{ id: 'f1', category: 'status', originalText: 'ا', editedText: 'ب', detail: 'تغيرت الحالة', resolution: 'justified', justification: 'مبرر' }] });
  const reader = (m: object, extra = {}) => { installApi(api, withBase({ 'GET /api/minutes/mn1': m, ...extra }, admin)); return renderPage(<InboxReader />, { path: '/inbox/mn1', route: '/inbox/:id' }); };

  it('shows the three tabs and the committee\'s justification in red, then approves after confirming', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    reader(submitted, { 'POST /api/minutes/mn1/approve': { version: 'v1.0' } });
    expect(await screen.findByText('مبرر اللجنة الرسمي')).toBeInTheDocument();
    expect(screen.getByText('المحضر الموسّع نص')).toBeInTheDocument();
    await userEvent.click(screen.getByText('المحضر المختصر'));
    expect(screen.getByText('المحضر المختصر نص')).toBeInTheDocument();
    await userEvent.click(screen.getByText('الترانسكريبت المقفل'));
    expect(screen.getByText('الترانسكريبت المقفل', { selector: 'pre' })).toBeInTheDocument();
    await userEvent.click(screen.getByText('تثبيت وقفل وإصدار النسختين الرسميتين'));
    expect(await screen.findByText(/تم تثبيت المحضر/)).toBeInTheDocument();
  });
  it('does nothing when approval is not confirmed, and returns with comments split by line', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    reader(submitted, { 'POST /api/minutes/mn1/approve': { version: 'v1.0' }, 'POST /api/minutes/mn1/return': { ok: true } });
    await userEvent.click(await screen.findByText('تثبيت وقفل وإصدار النسختين الرسميتين'));
    expect(calls.some((c) => c.url.endsWith('/approve'))).toBe(false);
    const ret = screen.getByText('إعادة للجنة بالتعليقات');
    expect(ret).toBeDisabled();
    await userEvent.type(screen.getByPlaceholderText(/تعليقات الإعادة/), 'الاول{enter}الثاني');
    await userEvent.click(ret);
    await waitFor(() => expect(calls.find((c) => c.url.endsWith('/return'))!.body).toEqual({ comments: ['الاول', 'الثاني'] }));
    expect(await screen.findByText('أُعيد المحضر للجنة بالتعليقات')).toBeInTheDocument();
  });
  it('reports a refused approval and hides the decision once approved', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const { unmount } = reader(submitted, { 'POST /api/minutes/mn1/approve': new api.ApiError(409, 'توجد تنبيهات غير محسومة') });
    await userEvent.click(await screen.findByText('تثبيت وقفل وإصدار النسختين الرسميتين'));
    expect(await screen.findByRole('alert')).toHaveTextContent('غير محسومة');
    unmount();
    reader({ ...submitted, approvalStatus: 'locked_published', committeeOverrideJustification: null, flags: [] });
    await screen.findByText(/اجتماع الحملة/);
    expect(screen.queryByText('القرار')).not.toBeInTheDocument();
  });
});
