import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import * as api from '../src/lib/api';
import Audit from '../src/pages/Audit';
import MemberDetail from '../src/pages/MemberDetail';
import MemberNew from '../src/pages/MemberNew';
import Members from '../src/pages/Members';
import Reviews from '../src/pages/Reviews';
import ViewAs from '../src/pages/ViewAs';
import { baseMe, calls, installApi, renderPage, withBase } from './utils';

const admin = baseMe({ isSecretariat: true, memberships: [{ committeeCode: '03', role: 'secretary' }], permissions: [4, 10] });
const memberRows = [
  { id: 'm1', username: 'sara', fullNameAr: 'سارة', status: 'active', totpEnrolled: false, memberships: [{ committeeCode: '02', role: 'liaison' }] },
  { id: 'm2', username: 'khaled', fullNameAr: 'خالد', status: 'frozen', totpEnrolled: true, memberships: [{ committeeCode: '04', role: 'member' }] },
];

describe('Members', () => {
  it('lists members with their committees, roles and status', async () => {
    installApi(api, withBase({ 'GET /api/members': memberRows }, admin));
    renderPage(<Members />);
    expect(await screen.findByText('سارة')).toBeInTheDocument();
    expect(screen.getByText('لم يفعّل 2FA')).toBeInTheDocument();
    expect(screen.getByText('مجمّد')).toBeInTheDocument();
    expect(screen.getByText('لجنة الاتصال والإعلام · ضابط ارتباط / ميسّر')).toBeInTheDocument();
  });
});

describe('MemberNew wizard', () => {
  it('goes through committees, account details and permissions, then shows the temporary credentials once', async () => {
    installApi(api, withBase({ 'POST /api/members': { id: 'new' } }, admin));
    renderPage(<MemberNew />);
    expect(await screen.findByText('اللجان والأدوار')).toBeInTheDocument();
    // add a second role, then remove it
    await userEvent.click(screen.getByText('إضافة صفة'));
    expect(screen.getAllByText('إزالة')).toHaveLength(2);
    await userEvent.click(screen.getAllByText('إزالة')[1]);
    const [committee, role] = screen.getAllByRole('combobox');
    await userEvent.selectOptions(committee, '03');
    await userEvent.selectOptions(role, 'secretary');
    await userEvent.click(screen.getByText('التالي'));

    expect(screen.getByText('التالي')).toBeDisabled();
    await userEvent.type(screen.getByLabelText('الاسم الكامل'), 'سارة أحمد');
    await userEvent.type(screen.getByLabelText(/اسم المستخدم/), 'Sara.A');
    await userEvent.click(screen.getByText('السابق'));
    await userEvent.click(screen.getByText('التالي'));
    await userEvent.click(screen.getByText('التالي'));

    expect(screen.getByText('مفاتيح الصلاحيات الخمسة عشر')).toBeInTheDocument();
    await userEvent.click((await screen.findAllByRole('checkbox'))[3]); // key 4, allowed for the Secretariat
    await userEvent.click(screen.getByText('إنشاء الحساب'));
    expect(await screen.findByText('تم إنشاء الحساب')).toBeInTheDocument();
    const body = calls.find((c) => c.url === '/api/members')!.body as { username: string; memberships: unknown[]; permissions: { permissionKey: number; isEnabled: boolean }[] };
    expect(body.username).toBe('sara.a');
    expect(body.memberships).toEqual([{ committeeCode: '03', role: 'secretary' }]);
    expect(body.permissions.find((p) => p.permissionKey === 4)!.isEnabled).toBe(true);
    expect(screen.getByText(/username: sara.a/)).toBeInTheDocument();
    await userEvent.click(screen.getByText('العودة للأعضاء'));
  });

  it('shows the server error, for example a duplicate username', async () => {
    installApi(api, withBase({ 'POST /api/members': new api.ApiError(409, 'اسم المستخدم مستخدم مسبقاً') }, admin));
    renderPage(<MemberNew />);
    await userEvent.click(await screen.findByText('التالي'));
    await userEvent.type(screen.getByLabelText('الاسم الكامل'), 'سارة أحمد');
    await userEvent.type(screen.getByLabelText(/اسم المستخدم/), 'sara');
    await userEvent.click(screen.getByText('التالي'));
    await userEvent.click(screen.getByText('إنشاء الحساب'));
    expect(await screen.findByRole('alert')).toHaveTextContent('مستخدم مسبقاً');
  });
});

describe('MemberDetail', () => {
  const detail = (over = {}) => ({
    id: 'm1', username: 'sara', fullNameAr: 'سارة', status: 'active', totpEnrolled: true, frozenReason: null,
    memberships: [{ committeeCode: '02', role: 'liaison' }],
    permissions: [{ permissionKey: 1, isEnabled: true, durationMode: 'permanent', expiresAt: null, reviewInterval: '1m' }], ...over,
  });

  it('saves permissions, resets 2FA and freezes with a reason', async () => {
    installApi(api, withBase({
      'GET /api/members/m1': detail(),
      'PUT /api/members/m1/permissions': { ok: true },
      'POST /api/members/m1/reset-2fa': { ok: true },
      'POST /api/members/m1/freeze': { ok: true },
    }, admin));
    renderPage(<MemberDetail />, { path: '/members/m1', route: '/members/:id' });
    expect(await screen.findByText('سارة')).toBeInTheDocument();
    await userEvent.click(screen.getByText('حفظ الصلاحيات'));
    expect(await screen.findByText(/تم حفظ الصلاحيات/)).toBeInTheDocument();
    expect((calls.find((c) => c.method === 'PUT')!.body as { permissions: unknown[] }).permissions).toHaveLength(15);
    await userEvent.click(screen.getByText('إعادة ضبط المصادقة الثنائية (هاتف مفقود)'));
    expect(await screen.findByText(/أُعيد ضبط المصادقة/)).toBeInTheDocument();
    const freeze = screen.getByText('تجميد الحساب');
    expect(freeze).toBeDisabled();
    await userEvent.type(screen.getByLabelText(/سبب التجميد/), 'انتهاء المهمة');
    await userEvent.click(freeze);
    await waitFor(() => expect(calls.find((c) => c.url === '/api/members/m1/freeze')!.body).toEqual({ reason: 'انتهاء المهمة' }));
  });

  it('shows a frozen member with the reason and lets the Secretariat reactivate them', async () => {
    installApi(api, withBase({ 'GET /api/members/m1': detail({ status: 'frozen', frozenReason: 'سفر طويل' }), 'POST /api/members/m1/unfreeze': { ok: true } }, admin));
    renderPage(<MemberDetail />, { path: '/members/m1', route: '/members/:id' });
    expect(await screen.findByText(/سفر طويل/)).toBeInTheDocument();
    await userEvent.click(screen.getByText('إعادة تفعيل الحساب'));
    expect(await screen.findByText('أُعيد تفعيل الحساب')).toBeInTheDocument();
  });

  it('reports failures from the server', async () => {
    installApi(api, withBase({ 'GET /api/members/m1': detail(), 'PUT /api/members/m1/permissions': new api.ApiError(400, 'المفتاح 4 لأمانة السر حصراً') }, admin));
    renderPage(<MemberDetail />, { path: '/members/m1', route: '/members/:id' });
    await userEvent.click(await screen.findByText('حفظ الصلاحيات'));
    expect(await screen.findByRole('alert')).toHaveTextContent('لأمانة السر حصراً');
  });
});

describe('Reviews', () => {
  it('lists overdue grants and records keep or revoke', async () => {
    let due = [{ permissionId: 'p1', memberId: 'm1', memberName: 'سارة', permissionKey: 1, dueAt: '2026-11-01T00:00:00Z' }, { permissionId: 'p2', memberId: 'm1', memberName: 'سارة', permissionKey: 2, dueAt: '2026-11-02T00:00:00Z' }];
    installApi(api, withBase({
      'GET /api/permission-reviews/due': () => due,
      'POST /api/permission-reviews/p1': () => { due = due.slice(1); return { ok: true }; },
      'POST /api/permission-reviews/p2': () => { due = []; return { ok: true }; },
    }, admin));
    renderPage(<Reviews />);
    expect(await screen.findAllByText('سارة')).toHaveLength(2);
    await userEvent.click(screen.getAllByText('إبقاء')[0]);
    await waitFor(() => expect(calls.find((c) => c.url === '/api/permission-reviews/p1')!.body).toEqual({ outcome: 'keep' }));
    await userEvent.click(await screen.findByText('سحب'));
    expect(await screen.findByText('لا توجد صلاحيات مستحقة للمراجعة الآن.')).toBeInTheDocument();
  });
});

describe('Audit log', () => {
  const entry = (seq: number, over = {}) => ({ seq, at: '2026-12-05T10:00:00Z', actorName: 'سارة', actorUsername: 'sara', action: 'member.created', target: 'member:1', details: {}, ...over });
  it('shows entries with Arabic action names, flags previews, and checks the chain', async () => {
    installApi(api, withBase({
      'GET /api/audit': [entry(2, { action: 'view_as.started', details: { viewAsSessionId: 'v' } }), entry(1, { action: 'x.unknown' })],
      'GET /api/audit/verify': { total: 2, broken: 0, ok: true },
    }, admin));
    renderPage(<Audit />);
    expect(await screen.findByText('بدء معاينة')).toBeInTheDocument();
    expect(screen.getByText('أثناء معاينة')).toBeInTheDocument();
    expect(screen.getByText('x.unknown')).toBeInTheDocument();
    await userEvent.click(screen.getByText('فحص سلامة السجل'));
    expect(await screen.findByText('السلسلة سليمة (2 سجل)')).toBeInTheDocument();
  });
  it('warns loudly when the chain is broken, and pages to older entries', async () => {
    const page1 = Array.from({ length: 100 }, (_, i) => entry(200 - i));
    installApi(api, withBase({
      'GET /api/audit': (_b: unknown, url: string) => (url.includes('before') ? [entry(50)] : page1),
      'GET /api/audit/verify': { total: 300, broken: 3, ok: false },
    }, admin));
    renderPage(<Audit />);
    await userEvent.click(await screen.findByText('الأقدم'));
    await waitFor(() => expect(calls.some((c) => c.url.includes('before=101'))).toBe(true));
    await userEvent.click(screen.getByText('فحص سلامة السجل'));
    expect(await screen.findByText('تم اكتشاف تلاعب في 3 سجل')).toBeInTheDocument();
  });
});

describe('ViewAs', () => {
  it('starts a preview of a specific member', async () => {
    installApi(api, withBase({ 'GET /api/members': memberRows, 'POST /api/view-as/start': { id: 'v' } }, admin));
    renderPage(<ViewAs />);
    const start = await screen.findByText('بدء المعاينة');
    expect(start).toBeDisabled();
    await screen.findByRole('option', { name: /سارة/ });
    await userEvent.selectOptions(screen.getAllByRole('combobox')[0], 'm1');
    await userEvent.type(screen.getByPlaceholderText('سبب المعاينة (اختياري)'), 'فحص');
    await userEvent.click(start);
    await waitFor(() => expect(calls.find((c) => c.url === '/api/view-as/start')!.body).toEqual({ mode: 'user', targetMemberId: 'm1', reason: 'فحص' }));
    expect(screen.queryByText('خالد (khaled)')).not.toBeInTheDocument(); // frozen members cannot be previewed
  });
  it('previews a role instead, and shows server errors', async () => {
    installApi(api, withBase({ 'GET /api/members': memberRows, 'POST /api/view-as/start': new api.ApiError(400, 'أنهِ المعاينة الحالية أولاً') }, admin));
    renderPage(<ViewAs />);
    await userEvent.click(await screen.findByLabelText('حسب الدور الوظيفي'));
    await userEvent.selectOptions(screen.getByRole('combobox'), 'coordinator');
    await userEvent.click(screen.getByText('بدء المعاينة'));
    expect(await screen.findByRole('alert')).toHaveTextContent('أنهِ المعاينة');
    expect(calls.find((c) => c.url === '/api/view-as/start')!.body).toEqual({ mode: 'role', targetRole: 'coordinator', reason: '' });
  });
});
