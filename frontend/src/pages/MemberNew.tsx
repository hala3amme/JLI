import { SECRETARIAT_COMMITTEE } from '@jli/shared';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import PermissionsEditor, { emptyGrants, grantsToPayload } from '../components/PermissionsEditor';
import { Button, Card, ErrorText, Field } from '../components/ui';
import { post } from '../lib/api';
import { useReference } from '../lib/reference';

interface Row { committeeCode: string; role: string }

function tempPassword() {
  const a = new Uint32Array(3);
  crypto.getRandomValues(a);
  return `Jli-${[...a].map((n) => n.toString(36)).join('')}-1`;
}

/** The Secretariat's three-step founding path (spec section 6): capacity and committees, central directory, permission keys. */
export default function MemberNew() {
  const { ref } = useReference();
  const nav = useNavigate();
  const [step, setStep] = useState(1);
  const [rows, setRows] = useState<Row[]>([{ committeeCode: '01', role: 'member' }]);
  const [username, setUsername] = useState('');
  const [fullName, setFullName] = useState('');
  const [pw, setPw] = useState(tempPassword());
  const [grants, setGrants] = useState(emptyGrants());
  const [error, setError] = useState<string>();
  const [done, setDone] = useState<{ username: string; pw: string }>();

  const isSecretariat = rows.some((r) => r.committeeCode === SECRETARIAT_COMMITTEE && ['secretary', 'secretary_assistant'].includes(r.role));
  const update = (i: number, patch: Partial<Row>) => setRows(rows.map((r, j) => (i === j ? { ...r, ...patch } : r)));

  async function submit() {
    setError(undefined);
    try {
      await post('/api/members', {
        username, fullNameAr: fullName, initialPassword: pw, memberships: rows, permissions: grantsToPayload(grants),
      });
      setDone({ username, pw });
    } catch (e) {
      setError((e as Error).message);
    }
  }

  if (done) {
    return (
      <Card title="تم إنشاء الحساب">
        <p className="mb-3 text-sm">سلّم بيانات الدخول التالية للعضو بطريقة آمنة. سيُطلب منه تغيير كلمة المرور وتفعيل المصادقة الثنائية عند أول دخول، ولن تُعرض كلمة المرور هذه مرة أخرى.</p>
        <dl dir="ltr" className="mb-4 space-y-1 rounded-lg bg-light p-3 font-mono text-sm">
          <div>username: {done.username}</div>
          <div>password: {done.pw}</div>
        </dl>
        <Button onClick={() => nav('/members')}>العودة للأعضاء</Button>
      </Card>
    );
  }

  return (
    <div className="max-w-3xl space-y-6">
      <h1 className="text-2xl font-bold">عضو جديد</h1>
      <ol className="flex gap-2 text-sm">
        {['السعة واللجان', 'الدليل المركزي', 'مفاتيح الصلاحيات'].map((t, i) => (
          <li key={t} className={`rounded-full px-3 py-1 ${step === i + 1 ? 'bg-navy text-gold' : 'bg-navy/10'}`}>{i + 1}. {t}</li>
        ))}
      </ol>

      {step === 1 && (
        <Card title="اللجان والأدوار">
          <p className="mb-3 text-sm text-navy/70">يمكن للعضو أن يحمل أكثر من صفة (Multi-Hat).</p>
          <div className="space-y-2">
            {rows.map((r, i) => (
              <div key={i} className="flex flex-wrap items-center gap-2">
                <select className="rounded border border-navy/20 bg-white px-2 py-2" value={r.committeeCode} onChange={(e) => update(i, { committeeCode: e.target.value })}>
                  {ref?.committees.map((c) => <option key={c.code} value={c.code}>{c.code} · {c.nameAr}{c.suspended ? ' (موقوفة)' : ''}</option>)}
                </select>
                <select className="rounded border border-navy/20 bg-white px-2 py-2" value={r.role} onChange={(e) => update(i, { role: e.target.value })}>
                  {ref?.roles.map((x) => <option key={x.code} value={x.code}>{x.nameAr}</option>)}
                </select>
                {rows.length > 1 && <Button variant="ghost" onClick={() => setRows(rows.filter((_, j) => j !== i))}>إزالة</Button>}
              </div>
            ))}
          </div>
          <div className="mt-4 flex gap-2">
            <Button variant="ghost" onClick={() => setRows([...rows, { committeeCode: '01', role: 'member' }])}>إضافة صفة</Button>
            <Button onClick={() => setStep(2)}>التالي</Button>
          </div>
        </Card>
      )}

      {step === 2 && (
        <Card title="بيانات الحساب">
          <div className="space-y-4">
            <Field label="الاسم الكامل" value={fullName} onChange={(e) => setFullName(e.target.value)} />
            <Field label="اسم المستخدم" dir="ltr" hint="أحرف إنجليزية وأرقام و . _ - فقط" value={username} onChange={(e) => setUsername(e.target.value.toLowerCase())} />
            <Field label="كلمة المرور المؤقتة" dir="ltr" hint="تُسلَّم للعضو ويغيّرها عند أول دخول" value={pw} onChange={(e) => setPw(e.target.value)} />
          </div>
          <div className="mt-4 flex gap-2">
            <Button variant="ghost" onClick={() => setStep(1)}>السابق</Button>
            <Button disabled={!fullName || username.length < 3 || pw.length < 10} onClick={() => setStep(3)}>التالي</Button>
          </div>
        </Card>
      )}

      {step === 3 && (
        <Card title="مفاتيح الصلاحيات الخمسة عشر">
          <PermissionsEditor value={grants} onChange={setGrants} isSecretariatMember={isSecretariat} />
          <div className="mt-4 space-y-3">
            <ErrorText>{error}</ErrorText>
            <div className="flex gap-2">
              <Button variant="ghost" onClick={() => setStep(2)}>السابق</Button>
              <Button onClick={submit}>إنشاء الحساب</Button>
            </div>
          </div>
        </Card>
      )}
    </div>
  );
}
