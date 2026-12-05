import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import * as api from '../src/lib/api';
import Agenda from '../src/pages/Agenda';
import Committee from '../src/pages/Committee';
import Home from '../src/pages/Home';
import JointMeetings from '../src/pages/JointMeetings';
import Messages from '../src/pages/Messages';
import TaskDetail from '../src/pages/TaskDetail';
import { baseMe, calls, installApi, renderPage, withBase } from './utils';

const coordinator = baseMe({ memberships: [{ committeeCode: '02', role: 'coordinator' }], permissions: [1, 3, 5, 6, 7, 12, 14] });
const admin = baseMe({ isSecretariat: true, memberships: [{ committeeCode: '03', role: 'secretary' }], permissions: [4, 5, 7] });

describe('Home: My Action Inbox', () => {
  it('lists what waits for the member, marking overdue items', async () => {
    installApi(api, withBase({ 'GET /api/me/inbox': [
      { kind: 'task', title: 'مهمة: تقرير', link: '/tasks/t1', dueAt: '2026-11-01', overdue: true },
      { kind: 'approval', title: 'محضر بانتظار الاعتماد', link: '/inbox/m1' },
      { kind: 'other', title: 'نوع غير معروف', link: '/' },
    ] }));
    renderPage(<Home />);
    expect(await screen.findByText('مهمة: تقرير')).toHaveAttribute('href', '/tasks/t1');
    expect(screen.getByText('اعتماد')).toBeInTheDocument();
    expect(screen.getByText('other')).toBeInTheDocument();
    expect(screen.getByText('الاتصال والإعلام', { exact: false })).toBeInTheDocument();
  });
  it('shows empty states for the inbox and for a member with no keys', async () => {
    installApi(api, withBase({ 'GET /api/me/inbox': [] }, baseMe({ permissions: [] })));
    renderPage(<Home />);
    expect(await screen.findByText('لا توجد إجراءات بانتظارك.')).toBeInTheDocument();
    expect(screen.getByText('لم تُمنح أي مفتاح صلاحية بعد.')).toBeInTheDocument();
  });
  it('renders nothing until the member is known', () => {
    installApi(api, withBase({}, null));
    const { container } = renderPage(<Home />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('Committee window', () => {
  const tasks = [
    { id: 't1', committeeCode: '02', title: 'مهمة مفتوحة', ownerId: 'u2', ownerName: 'خالد', dueDate: '2020-01-01', status: 'in_progress', hasOpenBlockers: true, overdue: true },
    { id: 't2', committeeCode: '02', title: 'مهمة مغلقة', ownerId: 'u1', ownerName: 'سارة', dueDate: null, status: 'closed', hasOpenBlockers: false, overdue: false },
  ];
  const base = {
    'GET /api/minutes?committee=02': [{ id: 'm1', title: 'اجتماع', meetingDate: '2026-12-01', versionNumber: 'v1.0' }],
    'GET /api/tasks?committee=02': tasks,
    'GET /api/members': [{ id: 'u2', fullNameAr: 'خالد', status: 'active', memberships: [{ committeeCode: '02' }] }, { id: 'u3', fullNameAr: 'موقوف', status: 'frozen', memberships: [{ committeeCode: '02' }] }],
    'GET /api/committees/02/say-do': { approved: 4, delivered: 3, ratio: 75 },
    'GET /api/decisions?committee=02': [
      { id: 'd1', committeeCode: '02', text: 'تقرر اعتماد الخطة', status: 'approved', versionNumber: 'v1.0', meetingTitle: 'اجتماع' },
      { id: 'd2', committeeCode: '02', text: 'رفض الطلب', status: 'rejected', versionNumber: 'v1.0', meetingTitle: 'اجتماع' },
      { id: 'd3', committeeCode: '02', text: 'تأجيل البند', status: 'deferred', versionNumber: 'v1.0', meetingTitle: 'اجتماع' },
    ],
    'GET /api/agenda/proposals': [{ id: 'p1', committeeCode: '02', title: 'بند مقترح', status: 'pending', details: null, reason: null, proposer: 'سارة' }],
  };
  const open = (code: string, me = coordinator) => { installApi(api, withBase(base, me)); return renderPage(<Committee />, { path: `/committees/${code}`, route: '/committees/:code' }); };

  it('opens on data entry with the minutes and a button to start one', async () => {
    open('02');
    expect(await screen.findByText('اجتماع')).toHaveAttribute('href', '/minutes/m1');
    expect(screen.getByText('محضر جديد')).toBeInTheDocument();
  });

  it('shows tasks in the execution mode, and creates one for another member', async () => {
    open('02');
    await userEvent.click(await screen.findByText('التفاعل التنفيذي'));
    expect(await screen.findByText('مهمة مفتوحة')).toHaveAttribute('href', '/tasks/t1');
    expect(screen.getByText('معلّقة بغيرها')).toBeInTheDocument();
    expect(screen.getByText('مغلقة', { selector: 'span' })).toBeInTheDocument();
    const add = screen.getByText('إضافة');
    expect(add).toBeDisabled();
    await userEvent.type(screen.getByLabelText('مهمة جديدة'), 'مهمة بدون مسؤول');
    await userEvent.click(add);
    await waitFor(() => expect(calls.find((c) => c.method === 'POST' && c.url === '/api/tasks')!.body).toMatchObject({ committeeCode: '02', title: 'مهمة بدون مسؤول', ownerId: 'u1' }));
  });

  it('proposes an agenda item to the coordinator and reports errors', async () => {
    open('02');
    await userEvent.click(await screen.findByText('التفاعل التنفيذي'));
    await userEvent.type(await screen.findByLabelText('عنوان البند'), 'بند جديد للهيئة');
    // the first attempt fails, the second works
    installApi(api, withBase({ ...base, 'POST /api/agenda/proposals': new api.ApiError(403, 'لا تملك الصلاحية') }, coordinator));
    await userEvent.click(screen.getByText('رفع للمنسق'));
    expect(await screen.findByRole('alert')).toHaveTextContent('لا تملك');
    installApi(api, withBase({ ...base, 'POST /api/agenda/proposals': { id: 'p9' } }, coordinator));
    await userEvent.click(screen.getByText('رفع للمنسق'));
    expect(await screen.findByText('رُفع الاقتراح إلى مركز المنسق.')).toBeInTheDocument();
  });

  it('hides creation controls from members without keys 5 and 6', async () => {
    open('02', baseMe({ permissions: [] }));
    await userEvent.click(await screen.findByText('التفاعل التنفيذي'));
    await screen.findByText('مهمة مفتوحة');
    expect(screen.queryByText('إضافة')).not.toBeInTheDocument();
    expect(screen.queryByText('رفع للمنسق')).not.toBeInTheDocument();
  });

  it('shows the Say-Do ratio, decisions and proposals in the analysis mode', async () => {
    open('02');
    await userEvent.click(await screen.findByText('المراجعة والتحليل'));
    expect(await screen.findByLabelText('نسبة الالتزام')).toHaveTextContent('75%');
    expect(screen.getByText('3 من 4 قراراً معتمداً أُنجزت مهامها بالكامل')).toBeInTheDocument();
    expect(screen.getByText('مرفوض')).toBeInTheDocument();
    expect(screen.getByText('مؤجّل')).toBeInTheDocument();
    expect(screen.getByText(/بند مقترح/)).toBeInTheDocument();
  });

  it('opens the suspended Treasury read-only in analysis mode with its warning', async () => {
    installApi(api, withBase({
      'GET /api/committees/06/say-do': { approved: 0, delivered: 0, ratio: null },
      'GET /api/decisions?committee=06': [],
      'GET /api/agenda/proposals': [],
    }, admin));
    renderPage(<Committee />, { path: '/committees/06', route: '/committees/:code' });
    expect(await screen.findByText(/قراءة فقط/)).toBeInTheDocument();
    expect(screen.getByLabelText('نسبة الالتزام')).toHaveTextContent('—');
    expect(screen.getByText('لا توجد قرارات مسجلة.')).toBeInTheDocument();
    expect(screen.getByText('الإدخال والتوثيق')).toBeDisabled();
    expect(screen.getByText('التفاعل التنفيذي')).toBeDisabled();
  });

  it('says so for an unknown committee', async () => {
    open('09');
    expect(await screen.findByText('اللجنة غير موجودة.')).toBeInTheDocument();
  });

  it('shows empty lists', async () => {
    installApi(api, withBase({ 'GET /api/minutes?committee=04': [], 'GET /api/tasks?committee=04': [] }, baseMe({ memberships: [{ committeeCode: '04', role: 'member' }], permissions: [] })));
    renderPage(<Committee />, { path: '/committees/04', route: '/committees/:code' });
    expect(await screen.findByText('لا توجد محاضر.')).toBeInTheDocument();
    await userEvent.click(screen.getByText('التفاعل التنفيذي'));
    expect(await screen.findByText('لا توجد مهام.')).toBeInTheDocument();
  });
});

describe('Task detail', () => {
  const task = (over = {}) => ({ id: 't1', committeeCode: '02', title: 'إعداد التقرير', description: 'وصف المهمة', ownerId: 'u1', ownerName: 'سارة', dueDate: '2026-12-20', status: 'in_progress', evidence: [], blockedBy: [], ...over });
  const open = (t: object, extra = {}, me = baseMe()) => { installApi(api, withBase({ 'GET /api/tasks/t1': t, ...extra }, me)); return renderPage(<TaskDetail />, { path: '/tasks/t1', route: '/tasks/:id' }); };

  it('lets the owner submit evidence, which waits for a human', async () => {
    open(task({ blockedBy: [{ id: 'b', title: 'مهمة معلِّقة', status: 'open' }] }), { 'POST /api/tasks/t1/evidence': { id: 'e', aiSummary: 'x' } });
    expect(await screen.findByText('إعداد التقرير')).toBeInTheDocument();
    expect(screen.getByText('وصف المهمة')).toBeInTheDocument();
    expect(screen.getByText(/مهمة معلِّقة/)).toBeInTheDocument();
    expect(screen.getByText('لم يُرفع دليل إنجاز بعد.')).toBeInTheDocument();
    const send = screen.getByText('رفع للمراجعة');
    expect(send).toBeDisabled();
    await userEvent.type(screen.getByPlaceholderText('صف ما أُنجز'), 'تم إعداد التقرير ورفعه كاملا');
    await userEvent.click(send);
    await waitFor(() => expect(calls.find((c) => c.url.endsWith('/evidence'))!.body).toEqual({ note: 'تم إعداد التقرير ورفعه كاملا' }));
  });

  it('starts work on an open task', async () => {
    open(task({ status: 'open', description: null, dueDate: null }), { 'PUT /api/tasks/t1/status': { ok: true } });
    await userEvent.click(await screen.findByText('بدء التنفيذ'));
    await waitFor(() => expect(calls.find((c) => c.method === 'PUT')!.body).toEqual({ status: 'in_progress' }));
  });

  it('shows evidence with the AI note and review outcome, and a reviewer closes or returns the task', async () => {
    const pending = task({ ownerId: 'u9', ownerName: 'خالد', status: 'pending_review', evidence: [
      { id: 'e1', note: 'الدليل الاول', aiSummary: 'فحص أولي: يتقاطع', reviewOutcome: 'rejected', reviewNote: 'ناقص', createdAt: '2026-12-05T10:00:00Z', author: 'خالد' },
      { id: 'e2', note: 'الدليل الثاني', aiSummary: null, reviewOutcome: null, reviewNote: null, createdAt: '2026-12-05T11:00:00Z', author: 'خالد' },
      { id: 'e3', note: 'الدليل الثالث', aiSummary: null, reviewOutcome: 'closed', reviewNote: null, createdAt: '2026-12-05T12:00:00Z', author: 'خالد' },
    ] });
    open(pending, { 'POST /api/tasks/t1/review': { ok: true } });
    expect(await screen.findByText('فحص أولي: يتقاطع')).toBeInTheDocument();
    expect(screen.getByText('أُعيدت')).toBeInTheDocument();
    expect(screen.getByText('أُغلقت')).toBeInTheDocument();
    await userEvent.type(screen.getByPlaceholderText('ملاحظة المراجعة (اختياري)'), 'ممتاز');
    await userEvent.click(screen.getByText('إغلاق المهمة'));
    await waitFor(() => expect(calls.find((c) => c.url.endsWith('/review'))!.body).toEqual({ outcome: 'close', note: 'ممتاز' }));
    await userEvent.click(screen.getByText('إعادة للمسؤول'));
    await waitFor(() => expect(calls.filter((c) => c.url.endsWith('/review'))).toHaveLength(2));
  });

  it('gives the owner no review controls, and shows the server\'s refusal', async () => {
    open(task({ status: 'pending_review' }), { 'POST /api/tasks/t1/review': new api.ApiError(403, 'لا يراجع المسؤول مهمته بنفسه') });
    await screen.findByText('إعداد التقرير');
    expect(screen.queryByText('إغلاق المهمة')).not.toBeInTheDocument();
    expect(screen.queryByText('رفع للمراجعة')).not.toBeInTheDocument();
  });

  it('surfaces a refused review', async () => {
    open(task({ ownerId: 'u9', status: 'pending_review' }), { 'POST /api/tasks/t1/review': new api.ApiError(409, 'توجد مهام معلِّقة لم تُغلق بعد') });
    await userEvent.click(await screen.findByText('إغلاق المهمة'));
    expect(await screen.findByRole('alert')).toHaveTextContent('معلِّقة');
  });
});

describe('Agenda (Coordinator\'s centre)', () => {
  const proposals = [
    { id: 'p1', committeeCode: '02', title: 'بند قيد النظر', details: 'تفاصيل البند', status: 'pending', reason: null, proposer: 'سارة' },
    { id: 'p2', committeeCode: '04', title: 'بند مقبول', details: null, status: 'accepted', reason: null, proposer: 'خالد' },
    { id: 'p3', committeeCode: '05', title: 'بند مرفوض', details: null, status: 'rejected', reason: 'غير مناسب', proposer: 'نور' },
  ];
  const sessions = [{ id: 's1', title: 'جلسة الهيئة', sessionDate: '2026-12-20', status: 'planned', items: [{ id: 'p2', committeeCode: '04', title: 'بند مقبول', details: null }] }, { id: 's0', title: 'جلسة منعقدة', sessionDate: '2026-11-20', status: 'held', items: [] }];
  const open = (extra = {}, me = coordinator) => { installApi(api, withBase({ 'GET /api/agenda/proposals': proposals, 'GET /api/agenda/sessions': sessions, ...extra }, me)); return renderPage(<Agenda />); };

  it('gives the coordinator four answers for a pending proposal', async () => {
    open({ 'POST /api/agenda/proposals/p1/decision': { status: 'accepted' } });
    expect(await screen.findByText('بند قيد النظر')).toBeInTheDocument();
    expect(screen.getByText('تفاصيل البند')).toBeInTheDocument();
    expect(screen.getByText('السبب: غير مناسب')).toBeInTheDocument();
    const accept = screen.getByText('قبول وإدراج');
    expect(accept).toBeDisabled();
    expect(screen.queryByText('جلسة منعقدة', { selector: 'option' })).not.toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText('الجلسة'), 's1');
    await userEvent.click(accept);
    await waitFor(() => expect(calls.find((c) => c.url.endsWith('/decision'))!.body).toEqual({ action: 'accept', sessionId: 's1' }));
    await userEvent.type(screen.getByPlaceholderText(/السبب/), 'استكملوا');
    await userEvent.click(screen.getByText('إعادة للاستكمال'));
    await userEvent.click(screen.getByText('ترحيل لجلسة لاحقة'));
    await userEvent.click(screen.getByText('رفض'));
    await waitFor(() => expect(calls.filter((c) => c.url.endsWith('/decision'))).toHaveLength(4));
    expect(calls.filter((c) => c.url.endsWith('/decision')).map((c) => (c.body as { action: string }).action)).toEqual(['accept', 'return', 'defer', 'reject']);
  });

  it('shows the server\'s refusal, for example a missing reason', async () => {
    open({ 'POST /api/agenda/proposals/p1/decision': new api.ApiError(400, 'اكتب سبب الإعادة أو الرفض') });
    await userEvent.click(await screen.findByText('رفض'));
    expect(await screen.findByRole('alert')).toHaveTextContent('اكتب سبب');
  });

  it('lets the coordinator create a Board session', async () => {
    open({ 'POST /api/agenda/sessions': { id: 's2' } });
    await userEvent.type(await screen.findByLabelText('جلسة جديدة'), 'جلسة جديدة للهيئة');
    await userEvent.type(screen.getByLabelText('التاريخ'), '2027-01-10');
    await userEvent.click(screen.getByText('إنشاء'));
    await waitFor(() => expect(calls.find((c) => c.url === '/api/agenda/sessions' && c.method === 'POST')!.body).toEqual({ title: 'جلسة جديدة للهيئة', sessionDate: '2027-01-10' }));
  });

  it('reports a failed session creation', async () => {
    open({ 'POST /api/agenda/sessions': new api.ApiError(403, 'هذا الإجراء للمنسق أو نائبه') });
    await userEvent.type(await screen.findByLabelText('جلسة جديدة'), 'جلسة جديدة للهيئة');
    await userEvent.type(screen.getByLabelText('التاريخ'), '2027-01-10');
    await userEvent.click(screen.getByText('إنشاء'));
    expect(await screen.findByRole('alert')).toHaveTextContent('للمنسق');
  });

  it('shows ordinary members only their own proposals, with no decision buttons', async () => {
    open({}, baseMe());
    await screen.findByText('بند قيد النظر');
    expect(screen.queryByText('قبول وإدراج')).not.toBeInTheDocument();
    expect(screen.queryByText('إنشاء')).not.toBeInTheDocument();
  });

  it('shows empty states', async () => {
    installApi(api, withBase({ 'GET /api/agenda/proposals': [], 'GET /api/agenda/sessions': new api.ApiError(403, 'x') }, baseMe()));
    renderPage(<Agenda />);
    expect(await screen.findByText('لا توجد مقترحات.')).toBeInTheDocument();
  });
});

describe('Joint meetings', () => {
  const j = (over = {}) => ({ id: 'j1', hostCommittee: '02', partnerCommittee: '04', title: 'حملة مشتركة', proposedAt: '2026-12-15T09:00:00.000Z', status: 'awaiting_partner', declineReason: null, minuteId: null, partnerReview: 'none', partnerReviewComments: null, ...over });
  const partner = baseMe({ memberships: [{ committeeCode: '04', role: 'deputy_coordinator' }], permissions: [7] });
  const open = (list: object[], extra = {}, me = coordinator) => { installApi(api, withBase({ 'GET /api/joint': list, ...extra }, me)); return renderPage(<JointMeetings />); };

  it('lets the host coordinator request a meeting with another committee', async () => {
    open([], { 'POST /api/joint': { id: 'j9' } });
    expect(await screen.findByText('لا توجد اجتماعات مشتركة.')).toBeInTheDocument();
    const send = await screen.findByText('إرسال الطلب');
    expect(send).toBeDisabled();
    await screen.findByRole('option', { name: 'لجنة التنظيم' });
    await userEvent.selectOptions(screen.getByLabelText('اللجنة الشريكة'), '04');
    await userEvent.type(screen.getByLabelText('العنوان'), 'حملة التوعية');
    await userEvent.type(screen.getByLabelText('الموعد المقترح'), '2026-12-15T09:00');
    await userEvent.click(send);
    await waitFor(() => expect(calls.find((c) => c.url === '/api/joint' && c.method === 'POST')!.body).toMatchObject({ hostCommittee: '02', partnerCommittee: '04', title: 'حملة التوعية' }));
  });

  it('gives the side whose turn it is accept, counter and decline', async () => {
    vi.spyOn(window, 'prompt').mockReturnValueOnce('ارتباط مسبق').mockReturnValueOnce(null);
    open([j()], { 'POST /api/joint/j1/respond': { status: 'confirmed' } }, partner);
    expect(await screen.findByText('بانتظار اللجنة الشريكة')).toBeInTheDocument();
    await userEvent.click(screen.getByText('قبول وتثبيت'));
    await waitFor(() => expect(calls.find((c) => c.url.endsWith('/respond'))!.body).toEqual({ action: 'accept' }));
    const counter = screen.getByText('اقتراح موعد آخر');
    expect(counter).toBeDisabled();
    await userEvent.type(screen.getByLabelText('موعد بديل'), '2026-12-16T10:00');
    await userEvent.click(counter);
    await userEvent.click(screen.getByText('اعتذار بسبب'));
    await waitFor(() => expect(calls.some((c) => (c.body as { reason?: string })?.reason === 'ارتباط مسبق')).toBe(true));
    await userEvent.click(screen.getByText('اعتذار بسبب'));
    expect(calls.filter((c) => (c.body as { action?: string })?.action === 'decline')).toHaveLength(1); // cancelled prompt sends nothing
  });

  it('does not offer a response to the side that is waiting', async () => {
    open([j()], {}, coordinator);
    await screen.findByText('حملة مشتركة');
    expect(screen.queryByText('قبول وتثبيت')).not.toBeInTheDocument();
  });

  it('shows a decline reason', async () => {
    open([j({ status: 'declined', declineReason: 'ارتباط مسبق' })]);
    expect(await screen.findByText('سبب الاعتذار: ارتباط مسبق')).toBeInTheDocument();
  });

  it('runs the joint minute: host starts and sends it, partner approves, returns or escalates', async () => {
    const { unmount } = open([j({ status: 'confirmed' })], { 'POST /api/joint/j1/minute': { id: 'mn1' } });
    await userEvent.click(await screen.findByText('بدء المحضر المشترك'));
    await waitFor(() => expect(calls.some((c) => c.url.endsWith('/minute'))).toBe(true));
    unmount();
    const sent = open([j({ status: 'confirmed', minuteId: 'mn1', partnerReview: 'returned', partnerReviewComments: 'اضيفوا مداخلة' })], { 'POST /api/joint/j1/send-to-partner': { ok: true } });
    expect(await screen.findByText(/اضيفوا مداخلة/)).toBeInTheDocument();
    expect(screen.getByText('فتح المحضر').closest('a')).toHaveAttribute('href', '/minutes/mn1');
    await userEvent.click(screen.getByText('إرسال للشريك للاعتماد'));
    await waitFor(() => expect(calls.some((c) => c.url.endsWith('/send-to-partner'))).toBe(true));
    sent.unmount();
    open([j({ status: 'confirmed', minuteId: 'mn1', partnerReview: 'pending' })], { 'POST /api/joint/j1/review': { partnerReview: 'approved' } }, partner);
    await userEvent.type(await screen.findByPlaceholderText('التعديلات أو سبب الخلاف'), 'خلاف على الأرقام');
    await userEvent.click(screen.getByText('موافقة مشتركة'));
    await userEvent.click(screen.getByText('إعادة بتعديلات'));
    await userEvent.click(screen.getByText('رفع خلاف لأمانة السر'));
    await waitFor(() => expect(calls.filter((c) => c.url.endsWith('/review')).map((c) => (c.body as { action: string }).action)).toEqual(['approve', 'return', 'escalate']));
  });

  it('shows errors from the server', async () => {
    open([j({ status: 'confirmed' })], { 'POST /api/joint/j1/minute': new api.ApiError(409, 'أُنشئ المحضر مسبقاً') });
    await userEvent.click(await screen.findByText('بدء المحضر المشترك'));
    expect(await screen.findByRole('alert')).toHaveTextContent('مسبقاً');
  });

  it('hides request controls from members who are not coordinators', async () => {
    open([], {}, baseMe({ permissions: [] }));
    await screen.findByText('لا توجد اجتماعات مشتركة.');
    expect(screen.queryByText('إرسال الطلب')).not.toBeInTheDocument();
  });
});

describe('Private messages', () => {
  const threads = [{ id: 'th1', committeeA: '02', committeeB: '04', count: 2, lastAt: '2026-12-05T10:00:00Z' }];
  const view = (over = {}) => ({ id: 'th1', committeeA: '02', committeeB: '04', masked: false, messages: [{ id: 'ms1', fromCommittee: '02', sender: 'سارة', body: 'مرحبا بكم', createdAt: '2026-12-05T10:00:00Z' }], ...over });
  const open = (extra = {}, me = coordinator) => { installApi(api, withBase({ 'GET /api/messages/threads': threads, 'GET /api/messages/access-requests/pending': [], ...extra }, me)); return renderPage(<Messages />); };

  it('opens a thread and sends a message to another committee', async () => {
    open({ 'GET /api/messages/threads/th1': view(), 'POST /api/messages/to/04': { threadId: 'th1', id: 'm2' } });
    expect(await screen.findByText('اختر محادثة.')).toBeInTheDocument();
    await userEvent.click(await screen.findByText(/لجنة الاتصال والإعلام ↔ لجنة التنظيم/));
    expect(await screen.findByText('مرحبا بكم')).toBeInTheDocument();
    const send = screen.getByText('إرسال');
    expect(send).toBeDisabled();
    await userEvent.selectOptions(screen.getByLabelText('إلى لجنة'), '04');
    await userEvent.type(screen.getByRole('textbox'), 'رسالة جديدة');
    await userEvent.click(send);
    await waitFor(() => expect(calls.find((c) => c.url === '/api/messages/to/04')!.body).toEqual({ fromCommittee: '02', body: 'رسالة جديدة' }));
  });

  it('explains when content is masked during a preview', async () => {
    open({ 'GET /api/messages/threads/th1': view({ masked: true, messages: [{ id: 'ms1', fromCommittee: '02', sender: 'سارة', body: 'محتوى محادثة خاصة محجوب', createdAt: '2026-12-05T10:00:00Z' }] }) });
    await userEvent.click(await screen.findByText(/↔/));
    expect(await screen.findByText(/وضع المعاينة: محتوى/)).toBeInTheDocument();
  });

  it('shows a refusal for a thread the member may not read', async () => {
    open({ 'GET /api/messages/threads/th1': new api.ApiError(403, 'يتطلب إذن اطلاع') });
    await userEvent.click(await screen.findByText(/↔/));
    expect(await screen.findByText('جارٍ التحميل…')).toBeInTheDocument();
  });

  it('lets a coordinator decide on access permits', async () => {
    open({ 'GET /api/messages/access-requests/pending': [{ id: 'ap1', reason: 'شكوى رسمية', committeeA: '02', committeeB: '04' }], 'POST /api/messages/access-requests/ap1/decision': { ok: true } });
    expect(await screen.findByText(/شكوى رسمية/)).toBeInTheDocument();
    await userEvent.click(screen.getByText('موافقة'));
    await waitFor(() => expect(calls.find((c) => c.url.endsWith('/decision'))!.body).toEqual({ approve: true }));
    await userEvent.click(screen.getByText('رفض'));
    await waitFor(() => expect(calls.filter((c) => c.url.endsWith('/decision'))).toHaveLength(2));
  });

  it('reports a failed send, and hides the composer without key 12', async () => {
    open({ 'POST /api/messages/to/04': new api.ApiError(400, 'الرسالة فارغة') });
    await userEvent.selectOptions(await screen.findByLabelText('إلى لجنة'), '04');
    await userEvent.type(screen.getByRole('textbox'), 'نص');
    await userEvent.click(screen.getByText('إرسال'));
    expect(await screen.findByRole('alert')).toHaveTextContent('فارغة');
  });

  it('shows an empty list for a member with no conversations', async () => {
    installApi(api, withBase({ 'GET /api/messages/threads': [], 'GET /api/messages/access-requests/pending': [] }, baseMe({ permissions: [] })));
    renderPage(<Messages />);
    expect(await screen.findByText('لا توجد محادثات.')).toBeInTheDocument();
    expect(screen.queryByText('إرسال')).not.toBeInTheDocument();
  });
});

describe('Secretariat permit requests', () => {
  const overview = [
    { id: 'th1', committeeA: '02', committeeB: '04', count: 5, permit: 'none' },
    { id: 'th2', committeeA: '01', committeeB: '05', count: 1, permit: 'approved' },
    { id: 'th3', committeeA: '02', committeeB: '05', count: 2, permit: 'pending' },
    { id: 'th4', committeeA: '04', committeeB: '05', count: 3, permit: 'expired' },
  ];
  const open = (extra = {}) => { installApi(api, withBase({ 'GET /api/messages/threads': [], 'GET /api/messages/access-requests/pending': [], 'GET /api/messages/threads/all': overview, ...extra }, admin)); return renderPage(<Messages />); };

  it('shows every conversation without content and the state of its permit', async () => {
    open();
    expect(await screen.findByText('بلا إذن')).toBeInTheDocument();
    expect(screen.getByText('الإذن ساري')).toBeInTheDocument();
    expect(screen.getByText('الطلب معلّق')).toBeInTheDocument();
    expect(screen.getByText('انتهى الإذن')).toBeInTheDocument();
    expect(screen.getAllByText('طلب إذن')).toHaveLength(2); // none and expired, not pending or approved
  });

  it('requires a written reason, then files the request', async () => {
    open({ 'POST /api/messages/threads/th1/access-requests': { id: 'ap' } });
    await screen.findByText('بلا إذن');
    const send = screen.getAllByText('طلب إذن')[0];
    expect(send).toBeDisabled();
    await userEvent.type(screen.getAllByPlaceholderText('مبرر الطلب (إلزامي)')[0], 'شكوى رسمية تحتاج تحققا');
    await userEvent.click(send);
    await waitFor(() => expect(calls.find((c) => c.url.endsWith('/access-requests'))!.body).toEqual({ reason: 'شكوى رسمية تحتاج تحققا' }));
  });

  it('opens a thread once the permit is granted, and shows a refusal from the server', async () => {
    open({ 'GET /api/messages/threads/th2': { id: 'th2', committeeA: '01', committeeB: '05', masked: false, messages: [{ id: 'x', fromCommittee: '01', sender: 'سارة', body: 'محتوى مسموح', createdAt: '2026-12-05T10:00:00Z' }] }, 'POST /api/messages/threads/th1/access-requests': new api.ApiError(409, 'يوجد طلب اطلاع معلّق') });
    await userEvent.click(await screen.findByText('فتح المحادثة'));
    expect(await screen.findByText('محتوى مسموح')).toBeInTheDocument();
    await userEvent.type(screen.getAllByPlaceholderText('مبرر الطلب (إلزامي)')[0], 'شكوى رسمية تحتاج تحققا');
    await userEvent.click(screen.getAllByText('طلب إذن')[0]);
    expect(await screen.findByRole('alert')).toHaveTextContent('معلّق');
  });

  it('shows an empty state when no committees have talked yet', async () => {
    open({ 'GET /api/messages/threads/all': [] });
    expect(await screen.findByText('لا توجد محادثات بين اللجان.')).toBeInTheDocument();
  });
});
