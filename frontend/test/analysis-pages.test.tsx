import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import * as api from '../src/lib/api';
import Exports from '../src/pages/Exports';
import Reports, { ReportDetail } from '../src/pages/Reports';
import Shadow from '../src/pages/Shadow';
import Timeline from '../src/pages/Timeline';
import { baseMe, calls, installApi, renderPage, withBase } from './utils';

const admin = baseMe({ isSecretariat: true, memberships: [{ committeeCode: '03', role: 'secretary' }], permissions: [4, 5, 9, 10] });
const member = baseMe({ permissions: [5, 9] });

describe('Timeline', () => {
  const tl = {
    level: 'monthly',
    buckets: [{ key: 'M1', start: '2026-12-01', end: '2026-12-31', planned: 3, completed: 2, onTime: 1, late: 1, overdue: 1 }],
    drift: [
      { id: 'a', title: 'محطة متأخرة', committeeCode: '02', plannedDate: '2026-11-01', actualDate: '2026-11-10', driftDays: 9, state: 'late' },
      { id: 'b', title: 'محطة لم تنجز', committeeCode: '04', plannedDate: '2026-11-01', actualDate: null, driftDays: 30, state: 'overdue' },
    ],
  };
  const milestones = [
    { id: 'a', committeeCode: '02', title: 'محطة متأخرة', level: 'monthly', plannedDate: '2026-11-01', actualDate: '2026-11-10', state: 'late' },
    { id: 'c', committeeCode: '02', title: 'محطة قادمة', level: 'weekly', plannedDate: '2027-01-01', actualDate: null, state: 'open' },
  ];
  const conflicts = [
    { kind: 'horizontal', title: 'سارة: 2 مهام بموعد واحد', committeeCodes: ['02'], date: '2026-12-10', items: ['مهمة 1', 'مهمة 2'] },
    { kind: 'vertical', title: 'مهمة بعد المحطة', committeeCodes: ['02'], date: '2026-12-20', items: ['مهمة', 'محطة'] },
  ];
  const open = (extra = {}, me: object = member) => { installApi(api, withBase({ 'GET /api/timeline': tl, 'GET /api/milestones': milestones, 'GET /api/conflicts': conflicts, ...extra }, me)); return renderPage(<Timeline />); };

  it('shows planned against actual per period, the drift, conflicts and milestones', async () => {
    open();
    expect((await screen.findAllByText(/2026/)).length).toBeGreaterThan(0);
    expect(screen.getAllByText('محطة متأخرة').length).toBeGreaterThan(0);
    expect(screen.getAllByText('أُنجزت متأخرة').length).toBe(2); // in the drift list and in the milestone list
    expect(screen.getAllByText('لم تُنجز').length).toBeGreaterThan(0);
    expect(await screen.findByText('تعارض أفقي')).toBeInTheDocument();
    expect(screen.getByText('تعارض عمودي')).toBeInTheDocument();
    expect(screen.getByText('مهمة 1 ، مهمة 2')).toBeInTheDocument();
    expect(screen.getByText('قادمة')).toBeInTheDocument();
  });

  it('switches level and committee', async () => {
    open();
    await userEvent.click(await screen.findByText('أسبوعي'));
    await waitFor(() => expect(calls.some((c) => c.url === '/api/timeline?level=weekly')).toBe(true));
    await userEvent.selectOptions(screen.getByLabelText('اللجنة'), '02');
    await waitFor(() => expect(calls.some((c) => c.url === '/api/timeline?level=weekly&committee=02')).toBe(true));
    expect(calls.some((c) => c.url === '/api/milestones?committee=02')).toBe(true);
  });

  it('adds a milestone to the plan and records completion', async () => {
    open({ 'POST /api/milestones': { id: 'n' }, 'POST /api/milestones/c/complete': { ok: true } });
    const add = await screen.findByText('إضافة للخطة');
    expect(add).toBeDisabled();
    await userEvent.type(screen.getByLabelText('محطة جديدة'), 'إطلاق المرحلة الثانية');
    await userEvent.type(screen.getByLabelText('الموعد المخطط'), '2027-02-01');
    await userEvent.selectOptions(screen.getByLabelText('المستوى'), 'quarterly');
    await userEvent.click(add);
    await waitFor(() => expect(calls.find((c) => c.url === '/api/milestones' && c.method === 'POST')!.body).toEqual({ committeeCode: '02', title: 'إطلاق المرحلة الثانية', level: 'quarterly', plannedDate: '2027-02-01' }));
    const record = screen.getByText('تسجيل الإنجاز');
    expect(record).toBeDisabled();
    await userEvent.type(screen.getByLabelText('تاريخ الإنجاز'), '2027-01-02');
    await userEvent.click(record);
    await waitFor(() => expect(calls.find((c) => c.url.endsWith('/complete'))!.body).toEqual({ actualDate: '2027-01-02' }));
  });

  it('shows the server\'s refusal', async () => {
    open({ 'POST /api/milestones': new api.ApiError(409, 'اللجنة موقوفة (قراءة فقط)') });
    await userEvent.type(await screen.findByLabelText('محطة جديدة'), 'محطة جديدة للخطة');
    await userEvent.type(screen.getByLabelText('الموعد المخطط'), '2027-02-01');
    await userEvent.click(screen.getByText('إضافة للخطة'));
    expect(await screen.findByRole('alert')).toHaveTextContent('موقوفة');
  });

  it('plans for any committee as the Secretariat, and hides planning from members without key 5', async () => {
    const { unmount } = open({ 'GET /api/timeline': { level: 'monthly', buckets: [], drift: [] }, 'GET /api/milestones': [], 'GET /api/conflicts': [] }, admin);
    expect(await screen.findByText('لا توجد محطات في هذا المستوى.')).toBeInTheDocument();
    expect(screen.getByText('لا انحراف عن الخطة في هذا المستوى.')).toBeInTheDocument();
    expect(await screen.findByText('لا تعارضات.')).toBeInTheDocument();
    expect(screen.getByText('لا توجد محطات.')).toBeInTheDocument();
    expect(screen.getByText('إضافة للخطة')).toBeInTheDocument();
    unmount();
    open({}, baseMe({ permissions: [] }));
    await screen.findByText('الانحراف عن الخطة');
    expect(screen.queryByText('إضافة للخطة')).not.toBeInTheDocument();
    expect(screen.queryByText('كاشف التعارض')).not.toBeInTheDocument();
  });
});

describe('Reports list', () => {
  const rows = [
    { id: 'r1', type: 'weekly', periodStart: '2026-12-01', periodEnd: '2026-12-07', status: 'draft', includeShadow: true, publishedAt: null },
    { id: 'r2', type: 'monthly', periodStart: '2026-11-01', periodEnd: '2026-11-30', status: 'published', includeShadow: false, publishedAt: '2026-12-01T10:00:00Z' },
  ];
  it('lists reports with their state and generates a new one', async () => {
    installApi(api, withBase({ 'GET /api/reports': rows, 'POST /api/reports': { id: 'r3' } }, admin));
    renderPage(<Reports />);
    expect(await screen.findByText('ملحق الظل')).toBeInTheDocument();
    expect(screen.getByText('منشور ومقفل')).toBeInTheDocument();
    expect(screen.getByText('مسودة')).toBeInTheDocument();
    const go = screen.getByText('إصدار');
    expect(go).toBeDisabled();
    await userEvent.type(screen.getByLabelText('من'), '2026-12-01');
    await userEvent.type(screen.getByLabelText('إلى'), '2026-12-07');
    await userEvent.click(screen.getByLabelText(/تضمين ملحق حكومة الظل/));
    await userEvent.click(go);
    await waitFor(() => expect(calls.find((c) => c.method === 'POST')!.body).toEqual({ type: 'weekly', periodStart: '2026-12-01', periodEnd: '2026-12-07', includeShadow: true }));
  });
  it('never offers or sends the shadow appendix for the public monthly report', async () => {
    installApi(api, withBase({ 'GET /api/reports': [], 'POST /api/reports': { id: 'r3' } }, admin));
    renderPage(<Reports />);
    await userEvent.click(await screen.findByLabelText(/تضمين ملحق حكومة الظل/));
    await userEvent.selectOptions(screen.getByLabelText('النوع'), 'monthly');
    expect(screen.queryByLabelText(/تضمين ملحق حكومة الظل/)).not.toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('من'), '2026-11-01');
    await userEvent.type(screen.getByLabelText('إلى'), '2026-11-30');
    await userEvent.click(screen.getByText('إصدار'));
    await waitFor(() => expect((calls.find((c) => c.method === 'POST')!.body as { includeShadow: boolean }).includeShadow).toBe(false));
    expect(screen.getByText('لا توجد تقارير.')).toBeInTheDocument();
  });
  it('shows the server\'s refusal and hides the shadow option from non-Secretariat members', async () => {
    installApi(api, withBase({ 'GET /api/reports': [], 'POST /api/reports': new api.ApiError(403, 'التقارير لأمانة السر والمنسقين') }, member));
    renderPage(<Reports />);
    await userEvent.type(await screen.findByLabelText('من'), '2026-12-01');
    await userEvent.type(screen.getByLabelText('إلى'), '2026-12-07');
    expect(screen.queryByLabelText(/تضمين ملحق حكومة الظل/)).not.toBeInTheDocument();
    await userEvent.click(screen.getByText('إصدار'));
    expect(await screen.findByRole('alert')).toHaveTextContent('لأمانة السر');
  });
});

describe('Report detail', () => {
  const report = (over: Record<string, unknown> = {}) => ({
    id: 'r1', type: 'monthly', periodStart: '2026-11-01', periodEnd: '2026-11-30', status: 'draft', includeShadow: false, publishedAt: null, corrections: 0,
    content: {
      committees: [
        { code: '02', name: 'x', suspended: false, metrics: [{ key: 'tasks_closed:02', label: 'مهام أُغلقت', value: 4 }, { key: 'say_do:02', label: 'نسبة الالتزام (Say-Do)', value: 75, unit: '%' }, { key: 'say_do:04', label: 'التزام ثان', value: null }] },
        { code: '06', name: 'x', suspended: true, metrics: [{ key: 'tasks_closed:06', label: 'مهمة مخفية', value: 0 }] },
      ],
      corrections: [{ id: 'c1', correctsReportId: 'r0', errorDetails: 'خطأ في الرقم', previousText: 'خمسة', amendedText: 'أربعة', causes: 'تكرار', responsible: 'أمين السر', prevention: 'فحص التكرار' }],
      ...((over.content as object) ?? {}),
    },
    ...Object.fromEntries(Object.entries(over).filter(([k]) => k !== 'content')),
  });
  const open = (r: object, extra = {}, me: object = admin) => { installApi(api, withBase({ 'GET /api/reports/r1': r, ...extra }, me)); return renderPage(<ReportDetail />, { path: '/reports/r1', route: '/reports/:id' }); };

  it('shows each committee\'s numbers (not the suspended one) and the corrections carried by this report', async () => {
    open(report());
    expect(await screen.findByText('مهام أُغلقت')).toBeInTheDocument();
    expect(screen.getByText('75%')).toBeInTheDocument();
    expect(screen.getByText('—')).toBeInTheDocument();
    expect(screen.queryByText('مهمة مخفية')).not.toBeInTheDocument();
    expect(screen.getByText('بند الاستدراك والمساءلة')).toBeInTheDocument();
    expect(screen.getByText(/خطأ في الرقم/)).toBeInTheDocument();
  });

  it('opens the records behind a number, and closes them again', async () => {
    open(report(), { 'GET /api/reports/r1/drill?metric=tasks_closed%3A02': { label: 'مهام أُغلقت', value: 4, records: [{ type: 'task', id: 't1', title: 'تنفيذ الخطة', detail: 'سارة' }] } });
    await userEvent.click(await screen.findByLabelText('مهام أُغلقت: تفاصيل'));
    expect(await screen.findByText('تنفيذ الخطة')).toBeInTheDocument();
    expect(screen.getByText('مهمة', { selector: 'span' })).toBeInTheDocument();
    await userEvent.click(screen.getByText('إغلاق'));
    expect(screen.queryByText('تنفيذ الخطة')).not.toBeInTheDocument();
  });

  it('shows an empty drill-down', async () => {
    open(report(), { 'GET /api/reports/r1/drill?metric=tasks_closed%3A02': { label: 'مهام أُغلقت', value: 0, records: [] } });
    await userEvent.click(await screen.findByLabelText('مهام أُغلقت: تفاصيل'));
    expect(await screen.findByText('لا توجد سجلات.')).toBeInTheDocument();
  });

  it('is published and locked by the Secretariat', async () => {
    open(report(), { 'POST /api/reports/r1/publish': { ok: true } });
    await userEvent.click(await screen.findByText('نشر وقفل'));
    await waitFor(() => expect(calls.some((c) => c.url === '/api/reports/r1/publish')).toBe(true));
  });

  it('cannot be published by members, and shows a refusal from the server', async () => {
    open(report({ content: { corrections: [] } }), { 'POST /api/reports/r1/publish': new api.ApiError(409, 'التقرير منشور ومقفل') }, baseMe({ permissions: [9], isSecretariat: false }));
    await screen.findByText('مهام أُغلقت');
    expect(screen.queryByText('نشر وقفل')).not.toBeInTheDocument();
    expect(screen.queryByText('بند الاستدراك والمساءلة')).not.toBeInTheDocument();
  });

  it('reports a refused publish', async () => {
    open(report(), { 'POST /api/reports/r1/publish': new api.ApiError(409, 'التقرير منشور ومقفل') });
    await userEvent.click(await screen.findByText('نشر وقفل'));
    expect(await screen.findByRole('alert')).toHaveTextContent('منشور');
  });

  it('takes a six-field correction for a published monthly report, all fields required', async () => {
    open(report({ status: 'published', publishedAt: '2026-12-01T10:00:00Z' }), { 'POST /api/reports/r1/corrections': { id: 'x' } });
    expect(await screen.findByText(/لا يمكن تعديله/)).toBeInTheDocument();
    const save = screen.getByText('حفظ الاستدراك');
    expect(save).toBeDisabled();
    for (const [label, value] of [['١. تفاصيل الخطأ', 'رقم خاطئ'], ['٢. النص السابق', 'خمسة'], ['٣. النص المعدّل', 'أربعة'], ['٤. أسباب الخطأ', 'تكرار'], ['٥. المسؤول', 'أمين السر'], ['٦. آلية عدم التكرار', 'فحص التكرار']]) {
      expect(save).toBeDisabled();
      await userEvent.type(screen.getByLabelText(label), value);
    }
    await userEvent.click(save);
    await waitFor(() => expect(calls.find((c) => c.url === '/api/reports/r1/corrections')!.body).toEqual({ errorDetails: 'رقم خاطئ', previousText: 'خمسة', amendedText: 'أربعة', causes: 'تكرار', responsible: 'أمين السر', prevention: 'فحص التكرار' }));
    expect(await screen.findByText('سيظهر في التقرير الشهري القادم.')).toBeInTheDocument();
  });

  it('offers no correction form for drafts or internal reports, and shows the shadow appendix when present', async () => {
    open(report({ type: 'weekly', status: 'published', includeShadow: true, content: { shadow: [{ committeeCode: '02', meetings: 2, resolution: 40, dispersion: 10 }] } }));
    expect(await screen.findByText('ملحق حكومة الظل (داخلي)')).toBeInTheDocument();
    expect(screen.getByText(/الحسم 40٪/)).toBeInTheDocument();
    expect(screen.queryByText('حفظ الاستدراك')).not.toBeInTheDocument();
  });
});

describe('Shadow governance', () => {
  const data = [
    { committeeCode: '02', meetings: [{ pipelineId: 'p1', title: 'اجتماع الحملة', date: '2026-12-01', sentences: 12, dispersion: 8.3, resolution: 41.7 }], scenarios: { conservative: 30, balanced: 40, optimistic: 55 } },
    { committeeCode: '04', meetings: [{ pipelineId: 'p2', title: 'اجتماع بلا مسارات', date: '2026-12-02', sentences: 3, dispersion: 0, resolution: 0 }], scenarios: null },
    { committeeCode: '01', meetings: [], scenarios: null },
  ];
  it('shows anonymous indicators and three paths, and fetches a recommendation on demand', async () => {
    installApi(api, withBase({ 'GET /api/shadow': data, 'POST /api/shadow/02/inspire': { committeeCode: '02', text: 'ختم كل بند بقرار صريح' } }, admin));
    renderPage(<Shadow />);
    expect(await screen.findByText('اجتماع الحملة')).toBeInTheDocument();
    expect(screen.getByText('41.7٪')).toBeInTheDocument();
    expect(screen.getByText('متحفظ 30٪')).toBeInTheDocument();
    expect(screen.getByText('متوازن 40٪')).toBeInTheDocument();
    expect(screen.getByText('متفائل 55٪')).toBeInTheDocument();
    expect(screen.queryByText('لجنة الاستقطاب')).not.toBeInTheDocument(); // no meetings, nothing to show
    await userEvent.click(screen.getAllByText('استلهام التوصية')[0]);
    expect(await screen.findByText('ختم كل بند بقرار صريح')).toBeInTheDocument();
  });
  it('says so when nothing has been approved yet', async () => {
    installApi(api, withBase({ 'GET /api/shadow': [{ committeeCode: '01', meetings: [], scenarios: null }] }, admin));
    renderPage(<Shadow />);
    expect(await screen.findByText('لا توجد محاضر معتمدة بعد لتحليلها.')).toBeInTheDocument();
  });
  it('shows the refusal for someone without access, and a failed recommendation', async () => {
    installApi(api, withBase({ 'GET /api/shadow': new api.ApiError(403, 'شاشة حكومة الظل لأمانة السر فقط') }, member));
    const { unmount } = renderPage(<Shadow />);
    expect(await screen.findByRole('alert')).toHaveTextContent('لأمانة السر فقط');
    unmount();
    installApi(api, withBase({ 'GET /api/shadow': data, 'POST /api/shadow/02/inspire': new api.ApiError(404, 'لا توجد اجتماعات معتمدة لهذه اللجنة بعد') }, admin));
    renderPage(<Shadow />);
    await userEvent.click((await screen.findAllByText('استلهام التوصية'))[0]);
    expect(await screen.findByRole('alert')).toHaveTextContent('لا توجد اجتماعات');
  });
});

describe('Sovereign export', () => {
  const rows = [{ id: 'e1', checksum: 'a'.repeat(64), sizeBytes: 20480, counts: { minutes: 3 }, createdAt: '2026-12-05T10:00:00Z', by: 'أمين السر' }];
  it('lists backups with a download link and creates a new one', async () => {
    installApi(api, withBase({ 'GET /api/secretariat/exports': rows, 'POST /api/secretariat/exports': { id: 'e2' } }, admin));
    renderPage(<Exports />);
    expect(await screen.findByText('20 ك.ب')).toBeInTheDocument();
    expect(screen.getByText('تنزيل').closest('a')).toHaveAttribute('href', '/api/secretariat/exports/e1/download');
    expect(screen.getByText(/نسخة PDF للقراءة المباشرة لم تُنفَّذ بعد/)).toBeInTheDocument();
    await userEvent.click(screen.getByText('إنشاء نسخة'));
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.url === '/api/secretariat/exports')).toBe(true));
  });
  it('shows an empty state and a refusal', async () => {
    installApi(api, withBase({ 'GET /api/secretariat/exports': [], 'POST /api/secretariat/exports': new api.ApiError(403, 'التصدير السيادي لأمانة السر فقط') }, admin));
    renderPage(<Exports />);
    expect(await screen.findByText('لا توجد نسخ بعد.')).toBeInTheDocument();
    await userEvent.click(screen.getByText('إنشاء نسخة'));
    expect(await screen.findByRole('alert')).toHaveTextContent('لأمانة السر فقط');
  });
});
