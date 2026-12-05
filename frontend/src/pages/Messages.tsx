import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Badge, Button, Card, ErrorText } from '../components/ui';
import { get, post } from '../lib/api';
import { useAuth } from '../lib/auth';
import { formatDateTime } from '../lib/format';
import { Thread, ThreadView } from '../lib/minutes';
import { useReference } from '../lib/reference';

/** Private channels between two committees. The Secretariat cannot read them without a documented access permit. */
export default function Messages() {
  const { me } = useAuth();
  const { ref, committeeName } = useReference();
  const qc = useQueryClient();
  const { data: threads } = useQuery({ queryKey: ['threads'], queryFn: () => get<Thread[]>('/api/messages/threads') });
  const { data: permits } = useQuery({ queryKey: ['permits'], queryFn: () => get<{ id: string; reason: string; committeeA: string; committeeB: string }[]>('/api/messages/access-requests/pending') });
  const [open, setOpen] = useState<string>();
  const [error, setError] = useState<string>();
  const [to, setTo] = useState('');
  const [body, setBody] = useState('');
  const { data: thread } = useQuery({ queryKey: ['thread', open], queryFn: () => get<ThreadView>(`/api/messages/threads/${open}`), enabled: !!open, retry: false });
  const myCodes = me?.memberships.map((m) => m.committeeCode) ?? [];
  const from = myCodes.find((c) => c !== '*' && c !== to) ?? '';
  async function run(fn: () => Promise<unknown>) {
    setError(undefined);
    try { await fn(); await qc.invalidateQueries(); } catch (e) { setError((e as Error).message); }
  }
  return (
    <div className="max-w-5xl space-y-6">
      <h1 className="text-2xl font-bold">المراسلات البينية الخاصة</h1>
      <ErrorText>{error}</ErrorText>
      {!!permits?.length && (
        <Card title="طلبات إذن اطلاع بانتظار موافقتك">
          <ul className="space-y-2 text-sm">
            {permits.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-3">
                <span className="flex-1">محادثة {committeeName(p.committeeA)} و{committeeName(p.committeeB)}: {p.reason}</span>
                <Button onClick={() => run(() => post(`/api/messages/access-requests/${p.id}/decision`, { approve: true }))}>موافقة</Button>
                <Button variant="ghost" onClick={() => run(() => post(`/api/messages/access-requests/${p.id}/decision`, { approve: false }))}>رفض</Button>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <div className="grid gap-4 md:grid-cols-3">
        <Card title="المحادثات">
          {!threads?.length ? <p className="text-sm text-navy/70">لا توجد محادثات.</p> : (
            <ul className="space-y-1 text-sm">
              {threads.map((t) => <li key={t.id}><button className={`w-full rounded-lg px-3 py-2 text-start ${open === t.id ? 'bg-navy text-gold' : 'hover:bg-light'}`} onClick={() => setOpen(t.id)}>{committeeName(t.committeeA)} ↔ {committeeName(t.committeeB)} <Badge>{t.count}</Badge></button></li>)}
            </ul>
          )}
          {me?.permissions.includes(12) && (
            <div className="mt-4 space-y-2 border-t border-navy/10 pt-3">
              <select aria-label="إلى لجنة" className="w-full rounded-lg border border-navy/20 bg-white px-2 py-2 text-sm" value={to} onChange={(e) => setTo(e.target.value)}>
                <option value="">رسالة جديدة إلى…</option>
                {ref?.committees.filter((c) => !c.suspended && !myCodes.includes(c.code)).map((c) => <option key={c.code} value={c.code}>{c.nameAr}</option>)}
              </select>
              <textarea className="w-full rounded-lg border border-navy/20 p-2 text-sm" rows={2} value={body} onChange={(e) => setBody(e.target.value)} />
              <Button disabled={!to || !from || !body.trim()} onClick={() => run(async () => { await post(`/api/messages/to/${to}`, { fromCommittee: from, body }); setBody(''); })}>إرسال</Button>
            </div>
          )}
        </Card>
        <div className="md:col-span-2">
          <Card title="الرسائل">
            {!open ? <p className="text-sm text-navy/70">اختر محادثة.</p> : !thread ? <p className="text-sm text-navy/70">جارٍ التحميل…</p> : (
              <ul className="space-y-3 text-sm">
                {thread.masked && <li className="rounded-lg bg-gold/15 p-2">وضع المعاينة: محتوى المحادثات الخاصة محجوب.</li>}
                {thread.messages.map((m) => <li key={m.id} className="rounded-lg bg-light p-3"><p className="text-xs text-navy/50">{m.sender} · {committeeName(m.fromCommittee)} · {formatDateTime(m.createdAt)}</p><p>{m.body}</p></li>)}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
