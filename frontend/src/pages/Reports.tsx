import { REPORT_TYPES_AR } from '@jli/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Badge, Button, Card, ErrorText, Field } from '../components/ui';
import { get, post } from '../lib/api';
import { useAuth } from '../lib/auth';
import { formatDate, formatDateTime } from '../lib/format';
import { Drill, ReportRow, ReportView, SOURCE_TYPE_AR } from '../lib/minutes';
import { useReference } from '../lib/reference';

type Kind = keyof typeof REPORT_TYPES_AR;

export default function Reports() {
  const { me } = useAuth();
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ['reports'], queryFn: () => get<ReportRow[]>('/api/reports') });
  const [type, setType] = useState<Kind>('weekly');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [shadow, setShadow] = useState(false);
  const create = useMutation({
    mutationFn: () => post('/api/reports', { type, periodStart: start, periodEnd: end, includeShadow: shadow && type !== 'monthly' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['reports'] }),
  });
  return (
    <div className="max-w-5xl space-y-6">
      <h1 className="text-2xl font-bold">التقارير</h1>
      <Card title="إصدار تقرير">
        <div className="grid gap-3 sm:grid-cols-4">
          <label className="block text-sm"><span className="mb-1 block font-medium">النوع</span>
            <select className="w-full rounded-lg border border-navy/20 bg-white px-3 py-2" value={type} onChange={(e) => setType(e.target.value as Kind)}>
              {(Object.keys(REPORT_TYPES_AR) as Kind[]).map((k) => <option key={k} value={k}>{REPORT_TYPES_AR[k]}</option>)}
            </select>
          </label>
          <Field label="من" type="date" value={start} onChange={(e) => setStart(e.target.value)} />
          <Field label="إلى" type="date" value={end} onChange={(e) => setEnd(e.target.value)} />
          <div className="flex items-end"><Button disabled={!start || !end || create.isPending} onClick={() => create.mutate()}>إصدار</Button></div>
        </div>
        {type !== 'monthly' && me?.isSecretariat && me.permissions.includes(10) && (
          <label className="mt-3 flex items-center gap-2 text-sm"><input type="checkbox" checked={shadow} onChange={(e) => setShadow(e.target.checked)} /> تضمين ملحق حكومة الظل (داخلي)</label>
        )}
        <ErrorText>{(create.error as Error | null)?.message}</ErrorText>
      </Card>
      <Card>
        {!data?.length ? <p className="text-sm text-navy/70">لا توجد تقارير.</p> : (
          <ul className="divide-y divide-navy/10">
            {data.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-3 py-3 text-sm">
                <Link className="flex-1 font-medium text-support hover:underline" to={`/reports/${r.id}`}>{REPORT_TYPES_AR[r.type]} · {formatDate(r.periodStart)} ← {formatDate(r.periodEnd)}</Link>
                {r.includeShadow && <Badge tone="gold">ملحق الظل</Badge>}
                <Badge tone={r.status === 'published' ? 'ok' : 'navy'}>{r.status === 'published' ? 'منشور ومقفل' : 'مسودة'}</Badge>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

/** One report. Every number opens the records it was counted from. */
export function ReportDetail() {
  const { id } = useParams();
  const { me } = useAuth();
  const { committeeName } = useReference();
  const qc = useQueryClient();
  const { data: r } = useQuery({ queryKey: ['report', id], queryFn: () => get<ReportView>(`/api/reports/${id}`) });
  const [drillKey, setDrillKey] = useState<string>();
  const { data: drill } = useQuery({ queryKey: ['drill', id, drillKey], queryFn: () => get<Drill>(`/api/reports/${id}/drill?metric=${encodeURIComponent(drillKey!)}`), enabled: !!drillKey });
  const empty = { errorDetails: '', previousText: '', amendedText: '', causes: '', responsible: '', prevention: '' };
  const [form, setForm] = useState(empty);
  const [error, setError] = useState<string>();
  const [saved, setSaved] = useState(false);
  if (!r) return null;
  const secretariat = !!me?.isSecretariat && me.permissions.includes(4);
  const labels: Record<keyof typeof empty, string> = { errorDetails: '١. تفاصيل الخطأ', previousText: '٢. النص السابق', amendedText: '٣. النص المعدّل', causes: '٤. أسباب الخطأ', responsible: '٥. المسؤول', prevention: '٦. آلية عدم التكرار' };
  const act = async (fn: () => Promise<unknown>) => { setError(undefined); try { await fn(); await qc.invalidateQueries(); } catch (e) { setError((e as Error).message); } };
  return (
    <div className="max-w-5xl space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-bold">{REPORT_TYPES_AR[r.type]}</h1>
        <Badge tone={r.status === 'published' ? 'ok' : 'navy'}>{r.status === 'published' ? 'منشور ومقفل' : 'مسودة'}</Badge>
        <span className="text-sm text-navy/60">{formatDate(r.periodStart)} ← {formatDate(r.periodEnd)}</span>
        {r.status === 'draft' && secretariat && <Button onClick={() => act(() => post(`/api/reports/${id}/publish`))}>نشر وقفل</Button>}
      </div>
      {r.status === 'published' && r.publishedAt && <p className="text-sm text-navy/60">نُشر في {formatDateTime(r.publishedAt)}. لا يمكن تعديله، وتُصحَّح أخطاؤه في التقرير اللاحق ببند الاستدراك.</p>}
      <ErrorText>{error}</ErrorText>

      {r.content.corrections.length > 0 && (
        <Card title="بند الاستدراك والمساءلة">
          <ul className="space-y-3 text-sm">
            {r.content.corrections.map((c) => (
              <li key={c.id} className="rounded-lg border border-gold bg-gold/10 p-3">
                <p><b>الخطأ:</b> {c.errorDetails}</p><p><b>النص السابق:</b> {c.previousText}</p><p><b>النص المعدّل:</b> {c.amendedText}</p>
                <p><b>الأسباب:</b> {c.causes}</p><p><b>المسؤول:</b> {c.responsible}</p><p><b>آلية عدم التكرار:</b> {c.prevention}</p>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {r.content.committees.filter((c) => !c.suspended).map((c) => (
        <Card key={c.code} title={committeeName(c.code)}>
          <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {c.metrics.map((m) => (
              <button key={m.key} onClick={() => setDrillKey(m.key)} className="rounded-lg bg-light p-3 text-start hover:ring-2 hover:ring-gold" aria-label={`${m.label}: تفاصيل`}>
                <span className="block text-2xl font-bold">{m.value == null ? '—' : `${m.value}${m.unit ?? ''}`}</span>
                <span className="text-xs text-navy/70">{m.label}</span>
              </button>
            ))}
          </div>
        </Card>
      ))}

      {r.content.shadow && (
        <Card title="ملحق حكومة الظل (داخلي)">
          <ul className="space-y-1 text-sm">{r.content.shadow.map((s) => <li key={s.committeeCode}>{committeeName(s.committeeCode)}: {s.meetings} اجتماعات · الحسم {s.resolution}٪ · التشتت {s.dispersion}٪</li>)}</ul>
        </Card>
      )}

      {drillKey && drill && (
        <Card title={`السجلات خلف الرقم: ${drill.label}`} actions={<Button variant="ghost" onClick={() => setDrillKey(undefined)}>إغلاق</Button>}>
          {!drill.records.length ? <p className="text-sm text-navy/70">لا توجد سجلات.</p> : (
            <ul className="divide-y divide-navy/10 text-sm">{drill.records.map((x) => <li key={x.id} className="py-2"><Badge>{SOURCE_TYPE_AR[x.type]}</Badge> {x.title} <span className="text-navy/50">{x.detail}</span></li>)}</ul>
          )}
        </Card>
      )}

      {r.status === 'published' && r.type === 'monthly' && secretariat && (
        <Card title="إضافة بند استدراك">
          <p className="mb-3 text-xs text-navy/60">الحقول الستة إلزامية، ويُدرج الاستدراك تلقائياً في التقرير الشهري القادم.</p>
          <div className="grid gap-3 sm:grid-cols-2">
            {(Object.keys(empty) as (keyof typeof empty)[]).map((k) => <Field key={k} label={labels[k]} value={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value })} />)}
          </div>
          <div className="mt-3 flex items-center gap-3">
            <Button disabled={Object.values(form).some((v) => v.trim().length < 2)} onClick={() => act(async () => { await post(`/api/reports/${id}/corrections`, form); setForm(empty); setSaved(true); })}>حفظ الاستدراك</Button>
            {saved && <span className="text-sm text-ok">سيظهر في التقرير الشهري القادم.</span>}
          </div>
        </Card>
      )}
    </div>
  );
}
