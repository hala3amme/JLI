import { useState } from 'react';
import { useAuth } from '../lib/auth';
import { post } from '../lib/api';
import { Button, ErrorText, Field } from '../components/ui';

interface EnrollStart { qrDataUrl: string; manualKey: string }

export default function Login() {
  const { me, refresh } = useAuth();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [recovery, setRecovery] = useState('');
  const [useRecovery, setUseRecovery] = useState(false);
  const [enroll, setEnroll] = useState<EnrollStart | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  const stage = me?.stage ?? 'credentials';

  async function run(fn: () => Promise<void>) {
    setError(undefined);
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const submitCredentials = () => run(async () => {
    const r = await post<{ stage: string }>('/api/auth/login', { username, password });
    setPassword('');
    if (r.stage === 'enroll_2fa') setEnroll(await post<EnrollStart>('/api/auth/2fa/enroll/start'));
    await refresh();
  });

  const startEnroll = () => run(async () => setEnroll(await post<EnrollStart>('/api/auth/2fa/enroll/start')));
  const confirmEnroll = () => run(async () => {
    const r = await post<{ recoveryCodes: string[] }>('/api/auth/2fa/enroll/confirm', { code });
    setCodes(r.recoveryCodes);
  });
  const verify = () => run(async () => {
    if (useRecovery) await post('/api/auth/2fa/recover', { recoveryCode: recovery });
    else await post('/api/auth/2fa/verify', { code });
    await refresh();
  });

  return (
    <div className="flex min-h-full flex-col items-center justify-center bg-navy px-4 py-10">
      <img src="/logo.png" alt="شعار المبادرة الليبرالية الأردنية" className="mb-4 w-56" />
      <div className="w-full max-w-md rounded-2xl bg-white p-7 shadow-xl">
        <h1 className="mb-1 text-xl font-bold">منصة الذاكرة المؤسسية والحوكمة</h1>
        <p className="mb-5 text-sm text-navy/60">أمانة السر</p>

        {codes ? (
          <div className="space-y-4">
            <p className="text-sm">تم تفعيل المصادقة الثنائية. احفظ رموز الاسترداد هذه في مكان آمن، فهي تُعرض مرة واحدة فقط وكل رمز يُستخدم مرة واحدة إذا فقدت هاتفك.</p>
            <ul dir="ltr" className="grid grid-cols-2 gap-2 rounded-lg bg-light p-3 font-mono text-sm">
              {codes.map((c) => <li key={c}>{c}</li>)}
            </ul>
            <Button className="w-full" onClick={() => refresh()}>تم الحفظ، متابعة</Button>
          </div>
        ) : stage === 'enroll_2fa' ? (
          <div className="space-y-4">
            <p className="text-sm">لحماية حسابك، فعّل المصادقة الثنائية بتطبيق Google Authenticator: امسح الرمز ثم أدخل الرمز المكوّن من ٦ أرقام.</p>
            {enroll ? (
              <>
                <img src={enroll.qrDataUrl} alt="رمز QR للمصادقة الثنائية" className="mx-auto h-48 w-48" />
                <p dir="ltr" className="break-all rounded bg-light p-2 text-center font-mono text-xs">{enroll.manualKey}</p>
                <Field label="رمز التطبيق" inputMode="numeric" maxLength={6} autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} />
                <Button className="w-full" disabled={busy || code.length !== 6} onClick={confirmEnroll}>تفعيل ومتابعة</Button>
              </>
            ) : (
              <Button className="w-full" onClick={startEnroll}>ابدأ التفعيل</Button>
            )}
            <ErrorText>{error}</ErrorText>
          </div>
        ) : stage === 'password_ok' ? (
          <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); verify(); }}>
            {useRecovery ? (
              <Field label="رمز الاسترداد" dir="ltr" value={recovery} onChange={(e) => setRecovery(e.target.value)} />
            ) : (
              <Field label="رمز المصادقة (٦ أرقام)" inputMode="numeric" maxLength={6} autoComplete="one-time-code" autoFocus value={code} onChange={(e) => setCode(e.target.value)} />
            )}
            <ErrorText>{error}</ErrorText>
            <Button className="w-full" disabled={busy}>تحقّق</Button>
            <button type="button" className="w-full text-sm text-support underline" onClick={() => setUseRecovery(!useRecovery)}>
              {useRecovery ? 'استخدم رمز التطبيق' : 'فقدت هاتفك؟ استخدم رمز استرداد'}
            </button>
          </form>
        ) : (
          <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); submitCredentials(); }}>
            <Field label="اسم المستخدم" dir="ltr" autoComplete="username" autoFocus value={username} onChange={(e) => setUsername(e.target.value)} />
            <Field label="كلمة المرور" type="password" dir="ltr" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
            <ErrorText>{error}</ErrorText>
            <Button className="w-full" disabled={busy || !username || !password}>دخول</Button>
          </form>
        )}
      </div>
      <p className="mt-6 text-sm tracking-wide text-gold">مسؤولية | اختيار | حرية</p>
    </div>
  );
}
