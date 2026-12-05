import { APPROVAL_STATUS_AR } from '@jli/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import FlagList from '../components/FlagList';
import Stepper from '../components/Stepper';
import { Badge, Button, Card, ErrorText } from '../components/ui';
import { get, post, put, uploadFile } from '../lib/api';
import { isVideo, prepareAudio } from '../lib/audio';
import { useAuth } from '../lib/auth';
import { formatDateTime } from '../lib/format';
import { Minute, TRIAL_NOTICE, isEditable } from '../lib/minutes';
import { useReference } from '../lib/reference';

const STEPS = ['المصدر', 'الترانسكريبت', 'المحضر الموسّع', 'أمانة السر'];
const area = 'w-full rounded-lg border border-navy/20 bg-white p-3 text-sm leading-7 outline-none focus:border-gold disabled:bg-light';

export default function MinuteWizard() {
  const { id } = useParams();
  const qc = useQueryClient();
  const { me } = useAuth();
  const { committeeName } = useReference();
  const { data: m } = useQuery({ queryKey: ['minute', id], queryFn: () => get<Minute>(`/api/minutes/${id}`) });
  const [view, setView] = useState<number | null>(null);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState<string>();
  const [paste, setPaste] = useState('');
  const [transcript, setTranscript] = useState('');
  const [detailed, setDetailed] = useState('');
  const [uncertain, setUncertain] = useState<string[]>([]);
  const [progress, setProgress] = useState(0);
  const [reopenReason, setReopenReason] = useState('');

  useEffect(() => { if (m) { setTranscript(m.purifiedTranscript ?? m.rawTranscript ?? ''); setDetailed(m.detailedMinuteText ?? ''); } }, [m?.id, m?.rawTranscript, m?.purifiedTranscript, m?.detailedMinuteText, m?.versionNumber]);
  const refresh = () => qc.invalidateQueries({ queryKey: ['minute', id] });

  const run = async (label: string, fn: () => Promise<unknown>) => {
    setError(undefined); setBusy(label);
    try { await fn(); await refresh(); } catch (e) { setError((e as Error).message); } finally { setBusy(undefined); }
  };

  if (!m) return null;
  const editable = isEditable(m);
  const canEditStep1 = editable && !m.transcriptLocked && me?.permissions.includes(1);
  const step = view ?? Math.min(m.wizardStep, 4);
  const stepperCurrent = m.approvalStatus === 'locked_published' ? 4 : m.wizardStep - 1;

  async function addFile(file: File) {
    await run('upload', async () => {
      setProgress(0);
      const p = await prepareAudio(file, setProgress);
      await uploadFile(`/api/minutes/${id}/sources/file?filename=${encodeURIComponent(p.filename)}&normalized16k=1${p.videoStripped ? '&videoStripped=1' : ''}`, p.blob);
    });
  }
  async function addDoc(file: File) {
    await run('upload', () => uploadFile(`/api/minutes/${id}/sources/file?filename=${encodeURIComponent(file.name)}`, file));
  }

  return (
    <div className="max-w-5xl space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-bold">{m.title}</h1>
        <Badge tone={m.approvalStatus === 'locked_published' ? 'ok' : 'gold'}>{APPROVAL_STATUS_AR[m.approvalStatus]} · {m.versionNumber}</Badge>
        <span className="text-sm text-navy/60">{committeeName(m.committeeCode)} · <span dir="ltr">{m.meetingRef}</span></span>
      </div>
      <Stepper steps={STEPS} current={stepperCurrent} />
      <nav className="flex gap-2 text-sm">
        {STEPS.map((s, i) => (
          <button key={s} disabled={i + 1 > m.wizardStep && m.approvalStatus !== 'locked_published'} onClick={() => setView(i + 1)}
            className={`rounded-full px-3 py-1 ${step === i + 1 ? 'bg-navy text-gold' : 'bg-navy/10 disabled:opacity-40'}`}>{s}</button>
        ))}
      </nav>
      {m.aiProvider === 'rule-based' && <p className="rounded-lg border border-gold bg-gold/15 p-3 text-sm">{TRIAL_NOTICE}</p>}
      <ErrorText>{error}</ErrorText>

      {m.comments.length > 0 && m.approvalStatus === 'returned_word_comments' && (
        <Card title="تعليقات أمانة السر">
          <ul className="list-inside list-disc space-y-1 text-sm">{m.comments.filter((c) => c.versionNumber === m.versionNumber).map((c) => <li key={c.id}>{c.body}</li>)}</ul>
        </Card>
      )}

      {step === 1 && (
        <div className="grid gap-4 md:grid-cols-2">
          <Card title="أ. الصوت والتسجيل">
            <p className="mb-3 text-sm text-navy/70">اسحب ملفاً صوتياً أو فيديو. يُستخلص الصوت في متصفحك فقط (١٦ كيلوهرتز أحادي) ويُحذف الفيديو قبل الرفع نهائياً.</p>
            <input type="file" accept="audio/*,video/*,.m4a,.opus,.amr,.3gp,.wma,.flac" disabled={!canEditStep1 || !!busy} onChange={(e) => e.target.files?.[0] && addFile(e.target.files[0])} />
            {busy === 'upload' && <p className="mt-2 text-sm">جارٍ تجهيز الملف… {Math.round(progress * 100)}%</p>}
          </Card>
          <Card title="ب. المستندات والنص">
            <input type="file" accept=".pdf,.docx,.txt" disabled={!canEditStep1 || !!busy} onChange={(e) => e.target.files?.[0] && addDoc(e.target.files[0])} />
            <textarea className={`${area} mt-3`} rows={5} placeholder="أو الصق نص المحضر هنا" value={paste} disabled={!canEditStep1} onChange={(e) => setPaste(e.target.value)} />
            <Button className="mt-2" variant="ghost" disabled={!canEditStep1 || paste.trim().length < 10 || !!busy} onClick={() => run('text', async () => { await post(`/api/minutes/${id}/sources/text`, { text: paste }); setPaste(''); })}>إضافة النص</Button>
          </Card>
          <div className="md:col-span-2">
            <Card title="المصادر المضافة" actions={canEditStep1 ? <Button disabled={!m.sources.length || !!busy} onClick={() => run('extract', async () => { await post(`/api/minutes/${id}/extract`); setView(2); })}>تفريغ واستخراج النص</Button> : undefined}>
              {m.sources.length ? (
                <ul className="space-y-1 text-sm">
                  {m.sources.map((s) => (
                    <li key={s.id} className="flex flex-wrap items-center gap-2">
                      <span dir="auto">{s.filename}</span>
                      {s.deleted ? <Badge tone="danger">حُذف الصوت (٩٠ يوماً)</Badge> : s.autoDeleteAt ? <Badge tone="gold">يُحذف في {formatDateTime(s.autoDeleteAt)}</Badge> : null}
                    </li>
                  ))}
                </ul>
              ) : <p className="text-sm text-navy/60">لم يُضف أي مصدر.</p>}
              {busy === 'extract' && <p className="mt-2 text-sm">جارٍ الاستخراج…</p>}
            </Card>
          </div>
        </div>
      )}

      {step === 2 && (
        <Card title="الترانسكريبت" actions={m.transcriptLocked ? <Badge tone="ok">مقفل كمرجع أصلي</Badge> : undefined}>
          <textarea className={area} rows={16} value={transcript} disabled={!canEditStep1} onChange={(e) => setTranscript(e.target.value)} />
          {uncertain.length > 0 && <p className="mt-2 text-sm text-danger">كلمات غير مؤكدة تحتاج مراجعتك: {uncertain.join('، ')}</p>}
          {canEditStep1 && (
            <div className="mt-3 flex flex-wrap gap-2">
              <Button variant="ghost" disabled={!!busy} onClick={() => run('purify', async () => { const r = await post<{ purifiedTranscript: string; uncertain: string[] }>(`/api/minutes/${id}/purify`); setTranscript(r.purifiedTranscript); setUncertain(r.uncertain); })}>تنقية الشوائب بالذكاء الاصطناعي</Button>
              <Button variant="ghost" disabled={!!busy} onClick={() => run('save', () => put(`/api/minutes/${id}/transcript`, { text: transcript }))}>حفظ التعديلات</Button>
              <Button disabled={!!busy || !transcript.trim()} onClick={() => { if (confirm('بعد القفل لا يتغير الترانسكريبت أبداً. متابعة؟')) run('lock', async () => { await put(`/api/minutes/${id}/transcript`, { text: transcript }); await post(`/api/minutes/${id}/lock-transcript`); setView(3); }); }}>اعتماد وقفل الترانسكريبت وتوليد المحضر</Button>
            </div>
          )}
        </Card>
      )}

      {step === 3 && (
        <div className="space-y-4">
          <FlagList flags={m.flags} readOnly={!editable} onResolve={(flagId, body) => run('flag', () => post(`/api/minutes/${id}/flags/${flagId}`, body))} />
          <div className="grid gap-4 lg:grid-cols-2">
            <Card title="المحضر الموسّع" actions={<Badge tone={m.fidelityCheckStatus === 'flagged_contradiction' ? 'danger' : 'ok'}>{{ pending: 'قيد الفحص', passed_stylistic: 'مطابق للأصل', flagged_contradiction: 'مخالفة للأصل', justified_for_secretariat: 'مخالفة مبرَّرة' }[m.fidelityCheckStatus ?? 'pending']}</Badge>}>
              <textarea className={area} rows={18} value={detailed} disabled={!editable || !me?.permissions.includes(3)} onChange={(e) => setDetailed(e.target.value)} />
              {editable && me?.permissions.includes(3) && (
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button variant="ghost" disabled={!!busy || detailed === m.detailedMinuteText} onClick={() => run('detail', () => put(`/api/minutes/${id}/detailed`, { text: detailed }))}>حفظ وفحص المطابقة</Button>
                  <Button disabled={!!busy || detailed !== m.detailedMinuteText || m.fidelityCheckStatus === 'flagged_contradiction'} onClick={() => run('submit', async () => { await post(`/api/minutes/${id}/submit`); setView(4); })}>رفع لأمانة السر للاعتماد</Button>
                </div>
              )}
            </Card>
            <Card title="المحضر المختصر (آلي ١٠٠٪)">
              <pre className="whitespace-pre-wrap text-sm leading-7">{m.summaryMinuteText}</pre>
              <p className="mt-2 text-xs text-navy/50">يتحدّث تلقائياً مع كل تعديل على المحضر الموسّع لضمان التطابق التام.</p>
            </Card>
          </div>
        </div>
      )}

      {step === 4 && (
        <Card title="اعتماد أمانة السر">
          {m.approvalStatus === 'submitted_to_secretariat' && <p className="text-sm">رُفع المحضر لأمانة السر. مهلة الاستجابة حتى <b>{m.slaDueAt && formatDateTime(m.slaDueAt)}</b> (٤٨ ساعة).</p>}
          {m.approvalStatus === 'draft' && <p className="text-sm">لم يُرفع المحضر بعد.</p>}
          {m.approvalStatus === 'returned_word_comments' && <p className="text-sm">أعادته أمانة السر بتعليقات، عدّل المحضر الموسّع ثم ارفعه من جديد.</p>}
          {m.approvalStatus === 'locked_published' && (
            <div className="space-y-4">
              <p className="text-sm">المحضر معتمد ومقفل ({m.versionNumber}). لا يمكن تعديله إلا بطلب إعادة فتح مسبَّب توافق عليه أمانة السر.</p>
              <ul className="space-y-1 text-sm">{m.versions.map((v) => <li key={v.versionNumber}>{v.versionNumber} · {formatDateTime(v.lockedAt)}{v.reopenReason ? ` · سبب إعادة الفتح: ${v.reopenReason}` : ''}</li>)}</ul>
              {me?.permissions.includes(14) && !m.reopenRequests.some((r) => r.status === 'pending') && (
                <div className="space-y-2">
                  <textarea className={area} rows={2} placeholder="سبب طلب إعادة الفتح (إلزامي)" value={reopenReason} onChange={(e) => setReopenReason(e.target.value)} />
                  <Button variant="ghost" disabled={reopenReason.trim().length < 10} onClick={() => run('reopen', async () => { await post(`/api/minutes/${id}/reopen-requests`, { reason: reopenReason }); setReopenReason(''); })}>طلب إعادة فتح</Button>
                </div>
              )}
            </div>
          )}
          {m.reopenRequests.map((r) => <p key={r.id} className="mt-3 text-sm">طلب إعادة فتح: {r.reason} — <Badge>{{ pending: 'قيد النظر', approved: 'مقبول', rejected: 'مرفوض' }[r.status]}</Badge>{r.decisionNote ? ` (${r.decisionNote})` : ''}</p>)}
        </Card>
      )}
    </div>
  );
}
