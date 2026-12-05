import { DECISION_CLASS_AR, TASK_STATUS_AR } from '@jli/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Badge, Button, Card, ErrorText, Field } from '../components/ui';
import { get, post } from '../lib/api';
import { useAuth } from '../lib/auth';
import { formatDate } from '../lib/format';
import { Decision, MinuteRow, Proposal, TaskRow } from '../lib/minutes';
import { useReference } from '../lib/reference';

type Mode = 'entry' | 'execution' | 'analysis';
const MODES: { key: Mode; label: string }[] = [
  { key: 'entry', label: 'الإدخال والتوثيق' },
  { key: 'execution', label: 'التفاعل التنفيذي' },
  { key: 'analysis', label: 'المراجعة والتحليل' },
];

/** One committee window with the spec's three work modes; each shows only its own controls (spec 2.2). */
export default function Committee() {
  const { code = '' } = useParams();
  const { ref } = useReference();
  const { me } = useAuth();
  const c = ref?.committees.find((x) => x.code === code);
  const [mode, setMode] = useState<Mode>(c?.suspended ? 'analysis' : 'entry');
  if (!c || !me) return <p>اللجنة غير موجودة.</p>;
  const active: Mode = c.suspended ? 'analysis' : mode; // a suspended committee opens read-only
  return (
    <div className="max-w-5xl space-y-6">
      <div className="flex items-center gap-3">
        <span className="rounded-lg bg-navy px-3 py-1 text-gold" dir="ltr">{c.code}</span>
        <h1 className="text-2xl font-bold">{c.nameAr}</h1>
        {c.suspended && <Badge tone="danger">موقوفة</Badge>}
      </div>
      {c.suspended && (
        <div className="rounded-xl border border-gold bg-gold/15 p-4 text-sm">
          هذه اللجنة موقوفة حالياً وتُفتح على وضع «التحليل والذاكرة — قراءة فقط». لا تُفعَّل إلا بموافقة مزدوجة من الهيئة الإدارية وأمانة السر.
        </div>
      )}
      <nav className="flex gap-2 text-sm" aria-label="أوضاع العمل">
        {MODES.map((m) => (
          <button key={m.key} disabled={c.suspended && m.key !== 'analysis'} onClick={() => setMode(m.key)} className={`rounded-full px-4 py-1.5 ${active === m.key ? 'bg-navy text-gold' : 'bg-navy/10 disabled:opacity-40'}`}>{m.label}</button>
        ))}
      </nav>
      {active === 'entry' && <EntryMode code={code} />}
      {active === 'execution' && <ExecutionMode code={code} />}
      {active === 'analysis' && <AnalysisMode code={code} />}
    </div>
  );
}

function EntryMode({ code }: { code: string }) {
  const { me } = useAuth();
  const { data } = useQuery({ queryKey: ['minutes', code], queryFn: () => get<MinuteRow[]>(`/api/minutes?committee=${code}`) });
  return (
    <Card title="المحاضر" actions={me?.permissions.includes(1) ? <Link to="/minutes"><Button>محضر جديد</Button></Link> : undefined}>
      {!data?.length ? <p className="text-sm text-navy/70">لا توجد محاضر.</p> : (
        <ul className="divide-y divide-navy/10">
          {data.map((m) => (
            <li key={m.id} className="flex items-center gap-3 py-2 text-sm">
              <Link className="flex-1 font-medium text-support hover:underline" to={`/minutes/${m.id}`}>{m.title}</Link>
              <span>{formatDate(m.meetingDate)}</span>
              <Badge>{m.versionNumber}</Badge>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function ExecutionMode({ code }: { code: string }) {
  const { me } = useAuth();
  const qc = useQueryClient();
  const { data: tasks } = useQuery({ queryKey: ['tasks', code], queryFn: () => get<TaskRow[]>(`/api/tasks?committee=${code}`) });
  const { data: members } = useQuery({ queryKey: ['members'], queryFn: () => get<{ id: string; fullNameAr: string; memberships: { committeeCode: string }[]; status: string }[]>('/api/members'), enabled: !!me?.isSecretariat });
  const [title, setTitle] = useState('');
  const [ownerId, setOwner] = useState('');
  const [dueDate, setDue] = useState('');
  const [propTitle, setPropTitle] = useState('');
  const [error, setError] = useState<string>();
  const create = useMutation({
    mutationFn: () => post('/api/tasks', { committeeCode: code, title, ownerId: ownerId || me!.id, dueDate: dueDate || undefined }),
    onSuccess: () => { setTitle(''); qc.invalidateQueries({ queryKey: ['tasks', code] }); },
    onError: (e: Error) => setError(e.message),
  });
  const propose = useMutation({
    mutationFn: () => post('/api/agenda/proposals', { committeeCode: code, title: propTitle }),
    onSuccess: () => { setPropTitle(''); setError(undefined); },
    onError: (e: Error) => setError(e.message),
  });
  return (
    <div className="space-y-4">
      <ErrorText>{error}</ErrorText>
      <Card title="المهام">
        {!tasks?.length ? <p className="text-sm text-navy/70">لا توجد مهام.</p> : (
          <ul className="divide-y divide-navy/10">
            {tasks.map((t) => (
              <li key={t.id} className="flex flex-wrap items-center gap-3 py-2 text-sm">
                <Link className="flex-1 font-medium text-support hover:underline" to={`/tasks/${t.id}`}>{t.title}</Link>
                <span className="text-navy/60">{t.ownerName}</span>
                {t.dueDate && <span className={t.overdue ? 'text-danger' : ''}>{formatDate(t.dueDate)}</span>}
                {t.hasOpenBlockers && <Badge tone="danger">معلّقة بغيرها</Badge>}
                <Badge tone={t.status === 'closed' ? 'ok' : 'gold'}>{TASK_STATUS_AR[t.status]}</Badge>
              </li>
            ))}
          </ul>
        )}
        {me?.permissions.includes(5) && (
          <div className="mt-4 grid gap-3 border-t border-navy/10 pt-4 sm:grid-cols-4">
            <Field label="مهمة جديدة" value={title} onChange={(e) => setTitle(e.target.value)} />
            <label className="block text-sm"><span className="mb-1 block font-medium">المسؤول</span>
              <select className="w-full rounded-lg border border-navy/20 bg-white px-3 py-2" value={ownerId} onChange={(e) => setOwner(e.target.value)}>
                <option value="">أنا</option>
                {members?.filter((m) => m.status === 'active' && m.memberships.some((x) => x.committeeCode === code) && m.id !== me.id).map((m) => <option key={m.id} value={m.id}>{m.fullNameAr}</option>)}
              </select>
            </label>
            <Field label="الموعد" type="date" value={dueDate} onChange={(e) => setDue(e.target.value)} />
            <div className="flex items-end"><Button disabled={title.trim().length < 3 || create.isPending} onClick={() => create.mutate()}>إضافة</Button></div>
          </div>
        )}
      </Card>
      {me?.permissions.includes(6) && code !== '00' && (
        <Card title="اقتراح بند لأجندة الهيئة الإدارية">
          <div className="flex flex-wrap items-end gap-3">
            <div className="min-w-[16rem] flex-1"><Field label="عنوان البند" value={propTitle} onChange={(e) => setPropTitle(e.target.value)} /></div>
            <Button disabled={propTitle.trim().length < 3 || propose.isPending} onClick={() => propose.mutate()}>رفع للمنسق</Button>
          </div>
          {propose.isSuccess && <p className="mt-2 text-sm text-ok">رُفع الاقتراح إلى مركز المنسق.</p>}
        </Card>
      )}
    </div>
  );
}

function AnalysisMode({ code }: { code: string }) {
  const { data: sayDo } = useQuery({ queryKey: ['say-do', code], queryFn: () => get<{ approved: number; delivered: number; ratio: number | null }>(`/api/committees/${code}/say-do`) });
  const { data: decisions } = useQuery({ queryKey: ['decisions', code], queryFn: () => get<Decision[]>(`/api/decisions?committee=${code}`) });
  const { data: proposals } = useQuery({ queryKey: ['proposals'], queryFn: () => get<Proposal[]>('/api/agenda/proposals') });
  return (
    <div className="space-y-4">
      <Card title="نسبة الالتزام (Say-Do)">
        <p className="text-3xl font-bold" aria-label="نسبة الالتزام">{sayDo?.ratio == null ? '—' : `${sayDo.ratio}%`}</p>
        <p className="mt-1 text-sm text-navy/70">{sayDo ? `${sayDo.delivered} من ${sayDo.approved} قراراً معتمداً أُنجزت مهامها بالكامل` : ''}</p>
      </Card>
      <Card title="سجل القرارات">
        {!decisions?.length ? <p className="text-sm text-navy/70">لا توجد قرارات مسجلة.</p> : (
          <ul className="divide-y divide-navy/10">
            {decisions.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center gap-3 py-2 text-sm">
                <Badge tone={d.status === 'approved' ? 'ok' : d.status === 'rejected' ? 'danger' : 'gold'}>{DECISION_CLASS_AR[d.status]}</Badge>
                <span className="flex-1">{d.text}</span>
                <span className="text-navy/50">{d.meetingTitle}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
      {code !== '00' && !!proposals?.filter((p) => p.committeeCode === code).length && (
        <Card title="اقتراحات الأجندة المرفوعة">
          <ul className="space-y-1 text-sm">{proposals.filter((p) => p.committeeCode === code).map((p) => <li key={p.id}>{p.title} · <Badge>{p.status}</Badge></li>)}</ul>
        </Card>
      )}
    </div>
  );
}
