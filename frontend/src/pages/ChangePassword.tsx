import { useState } from 'react';
import { post } from '../lib/api';
import { useAuth } from '../lib/auth';
import { Button, ErrorText, Field } from '../components/ui';

export default function ChangePassword() {
  const { refresh } = useAuth();
  const [a, setA] = useState('');
  const [b, setB] = useState('');
  const [error, setError] = useState<string>();
  async function submit() {
    if (a !== b) return setError('كلمتا المرور غير متطابقتين');
    try {
      await post('/api/auth/password', { newPassword: a });
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <div className="flex min-h-full items-center justify-center bg-navy px-4">
      <form className="w-full max-w-md space-y-4 rounded-2xl bg-white p-7" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <h1 className="text-xl font-bold">تغيير كلمة المرور المؤقتة</h1>
        <p className="text-sm text-navy/70">اختر كلمة مرور جديدة خاصة بك (١٠ أحرف على الأقل) قبل متابعة العمل.</p>
        <Field label="كلمة المرور الجديدة" type="password" dir="ltr" value={a} onChange={(e) => setA(e.target.value)} />
        <Field label="تأكيد كلمة المرور" type="password" dir="ltr" value={b} onChange={(e) => setB(e.target.value)} />
        <ErrorText>{error}</ErrorText>
        <Button className="w-full">حفظ ومتابعة</Button>
      </form>
    </div>
  );
}
