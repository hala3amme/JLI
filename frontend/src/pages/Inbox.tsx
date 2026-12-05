import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import FlagList from '../components/FlagList';
import { Badge, Button, Card, ErrorText } from '../components/ui';
import { get, post } from '../lib/api';
import { formatDateTime } from '../lib/format';
import { Minute, RadarRow } from '../lib/minutes';
import { useReference } from '../lib/reference';

interface InboxData {
  minutes: { id: string; meetingRef: string; committeeCode: string; title: string; versionNumber: string; slaDueAt: string; overdue: boolean; hasJustification: boolean }[];
  reopenRequests: { id: string; pipelineId: string; title: string; reason: string; slaDueAt: string; overdue: boolean }[];
}

/** The Secretariat's unified approval inbox: submitted minutes and reopen requests, with the 48-hour SLA. */
export default function Inbox() {
  const qc = useQueryClient();
  const { committeeName } = useReference();
  const { data } = useQuery({ queryKey: ['inbox'], queryFn: () => get<InboxData>('/api/secretariat/inbox') });
  const { data: radar } = useQuery({ queryKey: ['radar'], queryFn: () => get<RadarRow[]>('/api/secretariat/radar') });
  const [error, setError] = useState<string>();
  async function decide(id: string, approve: boolean) {
    setError(undefined);
    try { await post(`/api/reopen-requests/${id}/decision`, { approve }); await qc.invalidateQueries({ queryKey: ['inbox'] }); } catch (e) { setError((e as Error).message); }
  }
  return (
    <div className="max-w-5xl space-y-6">
      <h1 className="text-2xl font-bold">صندوق الاعتماد الموحّد</h1>
      <ErrorText>{error}</ErrorText>
      <Card title="رادار اللجان الست">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-navy/60"><tr className="border-b border-navy/10">
              <th className="py-2 text-start font-medium">اللجنة</th><th className="text-start font-medium">الإنجاز</th><th className="text-start font-medium">مهام معلّقة</th>
              <th className="text-start font-medium">متأخرة</th><th className="text-start font-medium">محاضر بانتظار الاعتماد</th><th className="text-start font-medium">Say-Do</th>
            </tr></thead>
            <tbody>
              {radar?.map((r) => (
                <tr key={r.committeeCode} className="border-b border-navy/5">
                  <td className="py-2"><Link className="text-support hover:underline" to={`/committees/${r.committeeCode}`}>{committeeName(r.committeeCode)}</Link>{r.suspended && <Badge tone="danger"> موقوفة</Badge>}</td>
                  <td>{r.completionPct == null ? '—' : `${r.completionPct}%`}</td><td>{r.openTasks}</td>
                  <td className={r.overdueTasks ? 'text-danger' : ''}>{r.overdueTasks}</td><td>{r.minutesAwaiting}</td><td>{r.sayDo == null ? '—' : `${r.sayDo}%`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      <Card title="محاضر بانتظار الاعتماد">
        {!data?.minutes.length ? <p className="text-sm text-navy/70">لا توجد محاضر بانتظارك.</p> : (
          <ul className="divide-y divide-navy/10">
            {data.minutes.map((m) => (
              <li key={m.id} className="flex flex-wrap items-center gap-3 py-3 text-sm">
                <Link className="flex-1 font-medium text-support hover:underline" to={`/inbox/${m.id}`}>{m.title} <span className="text-navy/50">· {committeeName(m.committeeCode)} · {m.versionNumber}</span></Link>
                {m.hasJustification && <Badge tone="danger">يتضمن مبرراً لمخالفة الأصل</Badge>}
                <Badge tone={m.overdue ? 'danger' : 'gold'}>{m.overdue ? 'تجاوز المهلة' : 'المهلة'} {formatDateTime(m.slaDueAt)}</Badge>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card title="طلبات إعادة الفتح">
        {!data?.reopenRequests.length ? <p className="text-sm text-navy/70">لا توجد طلبات.</p> : (
          <ul className="divide-y divide-navy/10">
            {data.reopenRequests.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-3 py-3 text-sm">
                <div className="flex-1"><Link className="font-medium text-support hover:underline" to={`/inbox/${r.pipelineId}`}>{r.title}</Link><p>{r.reason}</p></div>
                <Badge tone={r.overdue ? 'danger' : 'gold'}>{formatDateTime(r.slaDueAt)}</Badge>
                <Button onClick={() => decide(r.id, true)}>قبول</Button>
                <Button variant="ghost" onClick={() => decide(r.id, false)}>رفض</Button>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

/** Full-read screen with three tabs: the expanded minute (alerts highlighted), the summary, and the locked transcript. */
export function InboxReader() {
  const { id } = useParams();
  const qc = useQueryClient();
  const { data: m } = useQuery({ queryKey: ['minute', id], queryFn: () => get<Minute>(`/api/minutes/${id}`) });
  const [tab, setTab] = useState(1);
  const [comments, setComments] = useState('');
  const [error, setError] = useState<string>();
  const [done, setDone] = useState<string>();
  if (!m) return null;
  const pending = m.approvalStatus === 'submitted_to_secretariat';
  async function act(fn: () => Promise<unknown>, msg: string) {
    setError(undefined);
    try { await fn(); setDone(msg); await qc.invalidateQueries(); } catch (e) { setError((e as Error).message); }
  }
  return (
    <div className="max-w-5xl space-y-5">
      <h1 className="text-2xl font-bold">{m.title} <span className="text-base text-navy/50">{m.versionNumber}</span></h1>
      {m.committeeOverrideJustification && (
        <div className="rounded-xl border border-danger bg-danger/5 p-4 text-sm"><b className="text-danger">مبرر اللجنة لمخالفة الأصل:</b><pre className="mt-1 whitespace-pre-wrap">{m.committeeOverrideJustification}</pre></div>
      )}
      <FlagList flags={m.flags.filter((f) => f.resolution)} readOnly />
      <nav className="flex gap-2 text-sm">
        {['المحضر الموسّع', 'المحضر المختصر', 'الترانسكريبت المقفل'].map((t, i) => <button key={t} onClick={() => setTab(i + 1)} className={`rounded-full px-3 py-1 ${tab === i + 1 ? 'bg-navy text-gold' : 'bg-navy/10'}`}>{t}</button>)}
      </nav>
      <Card><pre className="whitespace-pre-wrap text-sm leading-7">{tab === 1 ? m.detailedMinuteText : tab === 2 ? m.summaryMinuteText : m.purifiedTranscript}</pre></Card>
      <ErrorText>{error}</ErrorText>
      {done && <p className="rounded-lg bg-ok/10 px-3 py-2 text-sm text-ok">{done}</p>}
      {pending && !done && (
        <Card title="القرار">
          <textarea className="w-full rounded-lg border border-navy/20 p-3 text-sm" rows={3} placeholder="تعليقات الإعادة للجنة (سطر لكل تعليق)" value={comments} onChange={(e) => setComments(e.target.value)} />
          <div className="mt-3 flex flex-wrap gap-2">
            <Button onClick={() => { if (confirm('تثبيت وقفل النسختين الرسميتين؟')) act(() => post(`/api/minutes/${id}/approve`), 'تم تثبيت المحضر وقفله وإدراجه في الذاكرة المؤسسية'); }}>تثبيت وقفل وإصدار النسختين الرسميتين</Button>
            <Button variant="ghost" disabled={!comments.trim()} onClick={() => act(() => post(`/api/minutes/${id}/return`, { comments: comments.split('\n').map((c) => c.trim()).filter(Boolean) }), 'أُعيد المحضر للجنة بالتعليقات')}>إعادة للجنة بالتعليقات</Button>
          </div>
        </Card>
      )}
    </div>
  );
}
