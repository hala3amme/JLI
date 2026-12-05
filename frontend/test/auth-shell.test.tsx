import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import * as api from '../src/lib/api';
import App from '../src/App';
import Shell from '../src/components/Shell';
import ChangePassword from '../src/pages/ChangePassword';
import Login from '../src/pages/Login';
import { baseMe, calls, installApi, renderPage, withBase } from './utils';

const secretariat = baseMe({ username: 'admin', fullNameAr: 'أمين السر', isSecretariat: true, memberships: [{ committeeCode: '03', role: 'secretary' }], permissions: [1, 3, 4, 5, 6, 7, 12, 14] });

describe('App gate', () => {
  it('shows the login screen for a signed-out visitor', async () => {
    installApi(api, withBase({}, null));
    renderPage(<App />);
    expect(await screen.findByText('دخول')).toBeInTheDocument();
  });
  it('shows the login screen while a session is half way through 2FA', async () => {
    installApi(api, withBase({}, baseMe({ stage: 'password_ok' })));
    renderPage(<App />);
    expect(await screen.findByText('تحقّق')).toBeInTheDocument();
  });
  it('forces a temporary password to be changed before anything else', async () => {
    installApi(api, withBase({}, baseMe({ mustChangePassword: true })));
    renderPage(<App />);
    expect(await screen.findByText('تغيير كلمة المرور المؤقتة')).toBeInTheDocument();
  });
  it("opens the member's home for a signed-in member", async () => {
    installApi(api, withBase({ 'GET /api/me/inbox': [] }));
    renderPage(<App />);
    expect(await screen.findByText('مرحباً، سارة أحمد')).toBeInTheDocument();
    expect(screen.queryByText('سجل التدقيق')).not.toBeInTheDocument();
  });
  it('gives the Secretariat its own area', async () => {
    installApi(api, withBase({ 'GET /api/me/inbox': [], 'GET /api/members': [] }, secretariat));
    renderPage(<App />, { path: '/members' });
    expect(await screen.findByText('عضو جديد')).toBeInTheDocument();
    expect(screen.getByText('سجل التدقيق')).toBeInTheDocument();
  });
  it('sends a member back home when they open a Secretariat page', async () => {
    installApi(api, withBase({ 'GET /api/me/inbox': [] }));
    renderPage(<App />, { path: '/members' });
    expect(await screen.findByText('مرحباً، سارة أحمد')).toBeInTheDocument();
  });
});

describe('Login', () => {
  it('signs in with a username and password, then asks for the authenticator code', async () => {
    let stage = 'none';
    installApi(api, withBase({
      'GET /api/auth/me': () => (stage === 'none' ? new api.ApiError(401, 'x') : baseMe({ stage })),
      'POST /api/auth/login': () => { stage = 'password_ok'; return { stage }; },
      'POST /api/auth/2fa/verify': () => { stage = 'active'; return { ok: true }; },
    }, null));
    renderPage(<Login />);
    await userEvent.type(await screen.findByLabelText('اسم المستخدم'), 'sara');
    await userEvent.type(screen.getByLabelText('كلمة المرور'), 'secret-pass');
    await userEvent.click(screen.getByText('دخول'));
    await userEvent.type(await screen.findByLabelText(/رمز المصادقة/), '123456');
    await userEvent.click(screen.getByText('تحقّق'));
    await waitFor(() => expect(calls.some((c) => c.url === '/api/auth/2fa/verify')).toBe(true));
    expect(calls.find((c) => c.url === '/api/auth/login')!.body).toEqual({ username: 'sara', password: 'secret-pass' });
  });

  it("shows the server's error for wrong credentials", async () => {
    installApi(api, withBase({ 'POST /api/auth/login': new api.ApiError(401, 'اسم المستخدم أو كلمة المرور غير صحيحة') }, null));
    renderPage(<Login />);
    await userEvent.type(await screen.findByLabelText('اسم المستخدم'), 'sara');
    await userEvent.type(screen.getByLabelText('كلمة المرور'), 'bad');
    await userEvent.click(screen.getByText('دخول'));
    expect(await screen.findByRole('alert')).toHaveTextContent('غير صحيحة');
  });

  it('starts enrolment straight away for a new member, then shows the recovery codes once', async () => {
    let logged = false;
    installApi(api, withBase({
      'GET /api/auth/me': () => (logged ? baseMe({ stage: 'enroll_2fa' }) : new api.ApiError(401, 'x')),
      'POST /api/auth/login': () => { logged = true; return { stage: 'enroll_2fa' }; },
      'POST /api/auth/2fa/enroll/start': { qrDataUrl: 'data:image/png;base64,AAAA', manualKey: 'ABCDEFGH' },
    }, null));
    renderPage(<Login />);
    await userEvent.type(await screen.findByLabelText('اسم المستخدم'), 'sara');
    await userEvent.type(screen.getByLabelText('كلمة المرور'), 'temp-pass-12');
    await userEvent.click(screen.getByText('دخول'));
    expect(await screen.findByText('ABCDEFGH')).toBeInTheDocument();
  });

  it('walks a member through enrolment from the half-signed-in state', async () => {
    installApi(api, withBase({
      'POST /api/auth/2fa/enroll/start': { qrDataUrl: 'data:image/png;base64,AAAA', manualKey: 'ABCDEFGH' },
      'POST /api/auth/2fa/enroll/confirm': { recoveryCodes: ['aaaaa-11111', 'bbbbb-22222'] },
    }, baseMe({ stage: 'enroll_2fa' })));
    renderPage(<Login />);
    await userEvent.click(await screen.findByText('ابدأ التفعيل'));
    expect(await screen.findByText('ABCDEFGH')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('رمز التطبيق'), '654321');
    await userEvent.click(screen.getByText('تفعيل ومتابعة'));
    expect(await screen.findByText('aaaaa-11111')).toBeInTheDocument();
    await userEvent.click(screen.getByText('تم الحفظ، متابعة'));
  });

  it('shows an error when the enrolment code is wrong', async () => {
    installApi(api, withBase({
      'POST /api/auth/2fa/enroll/start': { qrDataUrl: 'data:image/png;base64,AAAA', manualKey: 'KEY' },
      'POST /api/auth/2fa/enroll/confirm': new api.ApiError(400, 'الرمز غير صحيح'),
    }, baseMe({ stage: 'enroll_2fa' })));
    renderPage(<Login />);
    await userEvent.click(await screen.findByText('ابدأ التفعيل'));
    await userEvent.type(await screen.findByLabelText('رمز التطبيق'), '000000');
    await userEvent.click(screen.getByText('تفعيل ومتابعة'));
    expect(await screen.findByRole('alert')).toHaveTextContent('الرمز غير صحيح');
  });

  it('accepts a recovery code when the phone is lost', async () => {
    installApi(api, withBase({ 'POST /api/auth/2fa/recover': { ok: true } }, baseMe({ stage: 'password_ok' })));
    renderPage(<Login />);
    await userEvent.click(await screen.findByText('فقدت هاتفك؟ استخدم رمز استرداد'));
    await userEvent.type(screen.getByLabelText('رمز الاسترداد'), 'abcde-12345');
    await userEvent.click(screen.getByText('تحقّق'));
    await waitFor(() => expect(calls.find((c) => c.url === '/api/auth/2fa/recover')!.body).toEqual({ recoveryCode: 'abcde-12345' }));
    await userEvent.click(await screen.findByText('استخدم رمز التطبيق'));
    expect(screen.getByLabelText(/رمز المصادقة/)).toBeInTheDocument();
  });

  it('reports a rejected 2FA code', async () => {
    installApi(api, withBase({ 'POST /api/auth/2fa/verify': new api.ApiError(401, 'رمز المصادقة غير صحيح') }, baseMe({ stage: 'password_ok' })));
    renderPage(<Login />);
    await userEvent.type(await screen.findByLabelText(/رمز المصادقة/), '111111');
    await userEvent.click(screen.getByText('تحقّق'));
    expect(await screen.findByRole('alert')).toHaveTextContent('غير صحيح');
  });
});

describe('ChangePassword', () => {
  it('needs both fields to match, then saves', async () => {
    installApi(api, withBase({ 'POST /api/auth/password': { ok: true } }, baseMe({ mustChangePassword: true })));
    renderPage(<ChangePassword />);
    await userEvent.type(await screen.findByLabelText('كلمة المرور الجديدة'), 'new-long-pass-1');
    await userEvent.type(screen.getByLabelText('تأكيد كلمة المرور'), 'different-pass-1');
    await userEvent.click(screen.getByText('حفظ ومتابعة'));
    expect(await screen.findByRole('alert')).toHaveTextContent('غير متطابقتين');
    await userEvent.clear(screen.getByLabelText('تأكيد كلمة المرور'));
    await userEvent.type(screen.getByLabelText('تأكيد كلمة المرور'), 'new-long-pass-1');
    await userEvent.click(screen.getByText('حفظ ومتابعة'));
    await waitFor(() => expect(calls.find((c) => c.url === '/api/auth/password')!.body).toEqual({ newPassword: 'new-long-pass-1' }));
  });
  it("shows the server's complaint about a weak password", async () => {
    installApi(api, withBase({ 'POST /api/auth/password': new api.ApiError(400, 'كلمة المرور ١٠ أحرف على الأقل') }));
    renderPage(<ChangePassword />);
    await userEvent.type(await screen.findByLabelText('كلمة المرور الجديدة'), 'short');
    await userEvent.type(screen.getByLabelText('تأكيد كلمة المرور'), 'short');
    await userEvent.click(screen.getByText('حفظ ومتابعة'));
    expect(await screen.findByRole('alert')).toHaveTextContent('١٠ أحرف');
  });
});

describe('Shell', () => {
  it('lists only the committees a member belongs to, and everything for the Secretariat', async () => {
    installApi(api, withBase({}));
    const { unmount } = renderPage(<Shell />);
    expect(await screen.findByText('لجنة الاتصال والإعلام')).toBeInTheDocument();
    expect(screen.queryByText('لجنة التنظيم')).not.toBeInTheDocument();
    unmount();
    installApi(api, withBase({}, secretariat));
    renderPage(<Shell />);
    expect(await screen.findByText('لجنة أمانة الصندوق')).toBeInTheDocument();
    expect(screen.getByText('موقوفة')).toBeInTheDocument();
    expect(screen.getByText('صندوق الاعتماد')).toBeInTheDocument();
  });

  it('shows the agenda, joint meetings and messages links only with the right keys', async () => {
    installApi(api, withBase({}, baseMe({ permissions: [7, 12] })));
    renderPage(<Shell />);
    expect(await screen.findByText('مركز المنسق: الأجندة')).toBeInTheDocument();
    expect(screen.getByText('الاجتماعات المشتركة')).toBeInTheDocument();
    expect(screen.getByText('المراسلات البينية')).toBeInTheDocument();
  });

  it('logs out', async () => {
    installApi(api, withBase({ 'POST /api/auth/logout': { ok: true } }));
    renderPage(<Shell />);
    await userEvent.click(await screen.findByText('تسجيل الخروج'));
    await waitFor(() => expect(calls.some((c) => c.url === '/api/auth/logout')).toBe(true));
    expect(calls.some((c) => c.url === '/api/view-as/stop')).toBe(false);
  });

  it('shows the three anti-slip layers during View As, and ends the preview before logging out', async () => {
    const viewing = baseMe({ viewAs: { id: 'v1', mode: 'user', targetLabel: 'خالد', startedAt: '2026-12-05T10:00:00Z' } });
    installApi(api, withBase({ 'POST /api/view-as/stop': { ok: true }, 'POST /api/auth/logout': { ok: true } }, viewing));
    const { container } = renderPage(<Shell />);
    expect(await screen.findByText(/للقراءة فقط/)).toBeInTheDocument();
    expect(container.querySelector('.border-dashed')).not.toBeNull();
    expect(container.querySelector('[style*="background-image"]')).not.toBeNull();
    await userEvent.click(screen.getByText('إنهاء المعاينة والعودة لحساب أمانة السر'));
    await waitFor(() => expect(calls.filter((c) => c.url === '/api/view-as/stop')).toHaveLength(1));
    await userEvent.click(screen.getByText('تسجيل الخروج'));
    await waitFor(() => expect(calls.filter((c) => c.url === '/api/view-as/stop')).toHaveLength(2));
  });

  it('renders nothing for a signed-out visitor', () => {
    installApi(api, withBase({}, null));
    const { container } = renderPage(<Shell />);
    expect(container).toBeEmptyDOMElement();
  });
});
