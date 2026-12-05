import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Badge, Button, Card, ErrorText, Field } from '../components/ui';
import { get, post } from '../lib/api';
import { useAuth } from '../lib/auth';
import { formatDate } from '../lib/format';
import { BoardSession, COORDINATOR_ROLES, PROPOSAL_STATUS_AR, Proposal } from '../lib/minutes';
import { useReference } from '../lib/reference';

/** The Coordinator's centre: four answers for every proposed item (spec 5.2), and the Board's sessions. */
export default function Agenda() {
  const { me } = useAuth();
  const { committeeName } = useReference();
  const qc = useQueryClient();
  const isCoordinator = !!me && me.permissions.includes(7) && (me.isSecretariat || me.memberships.some((m) => COORDINATOR_ROLES.includes(m.role)));
  const { data: proposals } = useQuery({ queryKey: ['proposals'], queryFn: () => get<Proposal[]>('/api/agenda/proposals') });
  const { data: sessions } = useQuery({ queryKey: ['sessions'], queryFn: () => get<BoardSession[]>('/api/agenda/sessions'), retry: false });
  const [reason, setReason] = useState<Record<string, string>>({});
  const [pick, setPick] = useState<Record<string, string>>({});
  const [title, setTitle] = useState('');
  const [date, setDate] = useState('');
  const [error, setError] = useState<string>();
  const decide = useMutation({
    mutationFn: ({ id, body }: { id: string; body: object }) => post(`/api/agenda/proposals/${id}/decision`, body),
    onSuccess: () => { setError(undefined); qc.invalidateQueries(); },
    onError: (e: Error) => setError(e.message),
  });
  const planned = sessions?.filter((s) => s.status === 'planned') ?? [];
  return (
    <div className="max-w-5xl space-y-6">
      <h1 className="text-2xl font-bold">مركز المنسق: أجندة الهيئة الإدارية</h1>
      <ErrorText>{error}</ErrorText>
      <Card title="مقترحات البنود">
        {!proposals?.length ? <p className="text-sm text-navy/70">لا توجد مقترحات.</p> : (
          <ul className="divide-y divide-navy/10">
            {proposals.map((p) => (
              <li key={p.id} className="space-y-2 py-3 text-sm">
                <div className="flex flex-wrap items-center gap-3">
                  <Badge tone={p.status === 'accepted' ? 'ok' : p.status === 'rejected' ? 'danger' : 'gold'}>{PROPOSAL_STATUS_AR[p.status]}</Badge>
                  <b className="flex-1">{p.title}</b>
                  <span className="text-navy/60">{committeeName(p.committeeCode)} · {p.proposer}</span>
                </div>
                {p.details && <p>{p.details}</p>}
                {p.reason && <p className="text-navy/70">السبب: {p.reason}</p>}
                {isCoordinator && p.status === 'pending' && (
                  <div className="flex flex-wrap items-center gap-2">
                    <input className="min-w-[12rem] flex-1 rounded-lg border border-navy/20 px-3 py-1.5" placeholder="السبب (إلزامي للإعادة والرفض)" value={reason[p.id] ?? ''} onChange={(e) => setReason({ ...reason, [p.id]: e.target.value })} />
                    <select aria-label="الجلسة" className="rounded-lg border border-navy/20 bg-white px-2 py-1.5" value={pick[p.id] ?? ''} onChange={(e) => setPick({ ...pick, [p.id]: e.target.value })}>
                      <option value="">اختر الجلسة…</option>
                      {planned.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
                    </select>
                    <Button disabled={!pick[p.id]} onClick={() => decide.mutate({ id: p.id, body: { action: 'accept', sessionId: pick[p.id] } })}>قبول وإدراج</Button>
                    <Button variant="ghost" onClick={() => decide.mutate({ id: p.id, body: { action: 'return', reason: reason[p.id] } })}>إعادة للاستكمال</Button>
                    <Button variant="ghost" onClick={() => decide.mutate({ id: p.id, body: { action: 'defer', reason: reason[p.id] } })}>ترحيل لجلسة لاحقة</Button>
                    <Button variant="danger" onClick={() => decide.mutate({ id: p.id, body: { action: 'reject', reason: reason[p.id] } })}>رفض</Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card title="جلسات الهيئة الإدارية">
        {sessions?.map((s) => (
          <div key={s.id} className="mb-3 text-sm">
            <p className="font-bold">{s.title} · {formatDate(s.sessionDate)}</p>
            <ol className="list-inside list-decimal">{s.items.map((i) => <li key={i.id}>{i.title} ({committeeName(i.committeeCode)})</li>)}</ol>
          </div>
        ))}
        {isCoordinator && (
          <div className="flex flex-wrap items-end gap-3 border-t border-navy/10 pt-3">
            <Field label="جلسة جديدة" value={title} onChange={(e) => setTitle(e.target.value)} />
            <Field label="التاريخ" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            <Button disabled={title.trim().length < 3 || !date} onClick={async () => { try { await post('/api/agenda/sessions', { title, sessionDate: date }); setTitle(''); await qc.invalidateQueries(); } catch (e) { setError((e as Error).message); } }}>إنشاء</Button>
          </div>
        )}
      </Card>
    </div>
  );
}
