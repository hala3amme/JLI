import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Button, Card, ErrorText } from '../components/ui';
import { get, post } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useReference } from '../lib/reference';

interface Row { id: string; fullNameAr: string; username: string; status: string }

export default function ViewAs() {
  const { refresh } = useAuth();
  const { ref } = useReference();
  const { data: members } = useQuery({ queryKey: ['members'], queryFn: () => get<Row[]>('/api/members') });
  const [mode, setMode] = useState<'user' | 'role'>('user');
  const [target, setTarget] = useState('');
  const [role, setRole] = useState('member');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string>();

  async function start() {
    setError(undefined);
    try {
      await post('/api/view-as/start', mode === 'user' ? { mode, targetMemberId: target, reason } : { mode, targetRole: role, reason });
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <div className="max-w-2xl space-y-6">
      <h1 className="text-2xl font-bold">المعاينة بصفة عضو</h1>
      <Card>
        <ul className="mb-4 list-inside list-disc space-y-1 text-sm text-navy/70">
          <li>وضع قراءة فقط: تُعطَّل كل الإجراءات التنفيذية على الخادم.</li>
          <li>تُحجب نصوص المراسلات الخاصة بين اللجان.</li>
          <li>تُسجَّل كل جلسة معاينة: من عاين، ومتى، ولمدة كم.</li>
        </ul>
        <div className="space-y-4">
          <div className="flex gap-4 text-sm">
            <label><input type="radio" checked={mode === 'user'} onChange={() => setMode('user')} /> حسب عضو محدد</label>
            <label><input type="radio" checked={mode === 'role'} onChange={() => setMode('role')} /> حسب الدور الوظيفي</label>
          </div>
          {mode === 'user' ? (
            <select className="w-full rounded border border-navy/20 bg-white px-3 py-2" value={target} onChange={(e) => setTarget(e.target.value)}>
              <option value="">اختر العضو…</option>
              {members?.filter((m) => m.status === 'active').map((m) => <option key={m.id} value={m.id}>{m.fullNameAr} ({m.username})</option>)}
            </select>
          ) : (
            <select className="w-full rounded border border-navy/20 bg-white px-3 py-2" value={role} onChange={(e) => setRole(e.target.value)}>
              {ref?.roles.map((r) => <option key={r.code} value={r.code}>{r.nameAr}</option>)}
            </select>
          )}
          <input className="w-full rounded border border-navy/20 px-3 py-2" placeholder="سبب المعاينة (اختياري)" value={reason} onChange={(e) => setReason(e.target.value)} />
          <ErrorText>{error}</ErrorText>
          <Button disabled={mode === 'user' && !target} onClick={start}>بدء المعاينة</Button>
        </div>
      </Card>
    </div>
  );
}
