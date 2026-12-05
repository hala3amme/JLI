import { TIMELINE_LEVELS, TIMELINE_LEVEL_AR } from '@jli/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Badge, Button, Card, ErrorText, Field } from '../components/ui';
import { get, post } from '../lib/api';
import { useAuth } from '../lib/auth';
import { formatDate } from '../lib/format';
import { ConflictRow, MILESTONE_STATE_AR, MilestoneRow, TimelineData } from '../lib/minutes';
import { useReference } from '../lib/reference';

type Level = (typeof TIMELINE_LEVELS)[number];

/** Plan against reality at four levels, with drift and the conflict detector (spec 5.4). */
export default function Timeline() {
  const { me } = useAuth();
  const { ref, committeeName } = useReference();
  const qc = useQueryClient();
  const [level, setLevel] = useState<Level>('monthly');
  const [committee, setCommittee] = useState('');
  const q = committee ? `&committee=${committee}` : '';
  const { data: tl } = useQuery({ queryKey: ['timeline', level, committee], queryFn: () => get<TimelineData>(`/api/timeline?level=${level}${q}`) });
  const { data: list } = useQuery({ queryKey: ['milestones', committee], queryFn: () => get<MilestoneRow[]>(`/api/milestones${committee ? `?committee=${committee}` : ''}`) });
  const { data: conflicts } = useQuery({ queryKey: ['conflicts'], queryFn: () => get<ConflictRow[]>('/api/conflicts'), enabled: !!me?.permissions.includes(5) });
  const [title, setTitle] = useState('');
  const [date, setDate] = useState('');
  const [newLevel, setNewLevel] = useState<Level>('monthly');
  const [done, setDone] = useState<Record<string, string>>({});
  const [error, setError] = useState<string>();
  const myCommittees = ref?.committees.filter((c) => !c.suspended && (me?.isSecretariat || me?.memberships.some((m) => m.committeeCode === c.code))) ?? [];
  const planFor = committee || myCommittees[0]?.code;
  const run = useMutation({
    mutationFn: (fn: () => Promise<unknown>) => fn(),
    onSuccess: () => { setError(undefined); qc.invalidateQueries(); },
    onError: (e: Error) => setError(e.message),
  });
  return (
    <div className="max-w-6xl space-y-6">
      <h1 className="text-2xl font-bold">الخط الزمني: الخطة مقابل الواقع</h1>
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <nav className="flex gap-2" aria-label="مستوى الخطة">
          {TIMELINE_LEVELS.map((l) => <button key={l} onClick={() => setLevel(l)} className={`rounded-full px-4 py-1.5 ${level === l ? 'bg-navy text-gold' : 'bg-navy/10'}`}>{TIMELINE_LEVEL_AR[l]}</button>)}
        </nav>
        <select aria-label="اللجنة" className="rounded-lg border border-navy/20 bg-white px-3 py-1.5" value={committee} onChange={(e) => setCommittee(e.target.value)}>
          <option value="">كل اللجان</option>
          {ref?.committees.map((c) => <option key={c.code} value={c.code}>{c.nameAr}</option>)}
        </select>
      </div>
      <ErrorText>{error}</ErrorText>

      <Card title="الفترات">
        {!tl?.buckets.length ? <p className="text-sm text-navy/70">لا توجد محطات في هذا المستوى.</p> : (
          <table className="w-full text-sm">
            <thead className="text-navy/60"><tr className="border-b border-navy/10">
              <th className="py-2 text-start font-medium">الفترة</th><th className="text-start font-medium">المخطط</th><th className="text-start font-medium">المنجز فعلاً</th>
              <th className="text-start font-medium">في وقتها</th><th className="text-start font-medium">متأخرة</th><th className="text-start font-medium">لم تُنجز</th>
            </tr></thead>
            <tbody>
              {tl.buckets.map((b) => (
                <tr key={b.key} className="border-b border-navy/5">
                  <td className="py-2">{formatDate(b.start)} ← {formatDate(b.end)}</td><td>{b.planned}</td><td>{b.completed}</td><td className="text-ok">{b.onTime}</td>
                  <td className={b.late ? 'text-danger' : ''}>{b.late}</td><td className={b.overdue ? 'text-danger' : ''}>{b.overdue}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      <Card title="الانحراف عن الخطة">
        {!tl?.drift.length ? <p className="text-sm text-navy/70">لا انحراف عن الخطة في هذا المستوى.</p> : (
          <ul className="divide-y divide-navy/10">
            {tl.drift.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center gap-3 py-2 text-sm">
                <Badge tone="danger">{d.state === 'late' ? 'أُنجزت متأخرة' : 'لم تُنجز'}</Badge>
                <span className="flex-1 font-medium">{d.title} <span className="text-navy/50">· {committeeName(d.committeeCode)}</span></span>
                <span>{d.driftDays} يوماً</span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {conflicts && (
        <Card title="كاشف التعارض">
          {!conflicts.length ? <p className="text-sm text-navy/70">لا تعارضات.</p> : (
            <ul className="space-y-2 text-sm">
              {conflicts.map((c, i) => (
                <li key={i} className="rounded-lg bg-light p-3">
                  <Badge tone={c.kind === 'horizontal' ? 'gold' : 'danger'}>{c.kind === 'horizontal' ? 'تعارض أفقي' : 'تعارض عمودي'}</Badge> <b>{c.title}</b> · {formatDate(c.date)}
                  <p className="mt-1 text-navy/70">{c.items.join(' ، ')}</p>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}

      <Card title="المحطات">
        {!list?.length ? <p className="text-sm text-navy/70">لا توجد محطات.</p> : (
          <ul className="divide-y divide-navy/10">
            {list.map((m) => (
              <li key={m.id} className="flex flex-wrap items-center gap-3 py-2 text-sm">
                <span className="flex-1 font-medium">{m.title} <span className="text-navy/50">· {committeeName(m.committeeCode)} · {TIMELINE_LEVEL_AR[m.level as Level]}</span></span>
                <span>{formatDate(m.plannedDate)}</span>
                <Badge tone={m.state === 'done' ? 'ok' : m.state === 'open' ? 'navy' : 'danger'}>{MILESTONE_STATE_AR[m.state]}</Badge>
                {!m.actualDate && me?.permissions.includes(5) && (
                  <>
                    <input type="date" aria-label="تاريخ الإنجاز" className="rounded border border-navy/20 px-2 py-1" value={done[m.id] ?? ''} onChange={(e) => setDone({ ...done, [m.id]: e.target.value })} />
                    <Button variant="ghost" disabled={!done[m.id]} onClick={() => run.mutate(() => post(`/api/milestones/${m.id}/complete`, { actualDate: done[m.id] }))}>تسجيل الإنجاز</Button>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
        {me?.permissions.includes(5) && planFor && (
          <div className="mt-4 grid gap-3 border-t border-navy/10 pt-4 sm:grid-cols-4">
            <Field label="محطة جديدة" value={title} onChange={(e) => setTitle(e.target.value)} />
            <Field label="الموعد المخطط" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            <label className="block text-sm"><span className="mb-1 block font-medium">المستوى</span>
              <select className="w-full rounded-lg border border-navy/20 bg-white px-3 py-2" value={newLevel} onChange={(e) => setNewLevel(e.target.value as Level)}>
                {TIMELINE_LEVELS.map((l) => <option key={l} value={l}>{TIMELINE_LEVEL_AR[l]}</option>)}
              </select>
            </label>
            <div className="flex items-end"><Button disabled={title.trim().length < 3 || !date} onClick={() => run.mutate(async () => { await post('/api/milestones', { committeeCode: planFor, title, level: newLevel, plannedDate: date }); setTitle(''); })}>إضافة للخطة</Button></div>
          </div>
        )}
      </Card>
    </div>
  );
}
