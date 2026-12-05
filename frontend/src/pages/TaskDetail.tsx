import { TASK_STATUS_AR } from '@jli/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { Badge, Button, Card, ErrorText } from '../components/ui';
import { get, post, put } from '../lib/api';
import { useAuth } from '../lib/auth';
import { formatDate, formatDateTime } from '../lib/format';
import { TaskDetail as Task } from '../lib/minutes';

/** A task closes only after the owner submits evidence and a person reviews it; the AI's note is advice. */
export default function TaskDetail() {
  const { id } = useParams();
  const { me } = useAuth();
  const qc = useQueryClient();
  const { data: t } = useQuery({ queryKey: ['task', id], queryFn: () => get<Task>(`/api/tasks/${id}`) });
  const [note, setNote] = useState('');
  const [reviewNote, setReviewNote] = useState('');
  const [error, setError] = useState<string>();
  if (!t || !me) return null;
  const isOwner = t.ownerId === me.id;
  const run = async (fn: () => Promise<unknown>) => {
    setError(undefined);
    try { await fn(); await qc.invalidateQueries(); } catch (e) { setError((e as Error).message); }
  };
  return (
    <div className="max-w-3xl space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-bold">{t.title}</h1>
        <Badge tone={t.status === 'closed' ? 'ok' : 'gold'}>{TASK_STATUS_AR[t.status]}</Badge>
      </div>
      <p className="text-sm text-navy/70">المسؤول: {t.ownerName}{t.dueDate ? ` · الموعد ${formatDate(t.dueDate)}` : ''}</p>
      {t.description && <p className="text-sm">{t.description}</p>}
      <ErrorText>{error}</ErrorText>
      {t.blockedBy.length > 0 && (
        <Card title="معلّقة بانتظار"><ul className="list-inside list-disc text-sm">{t.blockedBy.map((b) => <li key={b.id}>{b.title} · {TASK_STATUS_AR[b.status]}</li>)}</ul></Card>
      )}
      <Card title="الأدلة والمراجعة">
        {!t.evidence.length ? <p className="text-sm text-navy/70">لم يُرفع دليل إنجاز بعد.</p> : (
          <ul className="space-y-3">
            {t.evidence.map((e) => (
              <li key={e.id} className="rounded-lg bg-light p-3 text-sm">
                <p>{e.note}</p>
                <p className="mt-1 text-xs text-navy/50">{e.author} · {formatDateTime(e.createdAt)}</p>
                {e.aiSummary && <p className="mt-2 rounded bg-white p-2 text-xs text-navy/70">{e.aiSummary}</p>}
                {e.reviewOutcome && <p className="mt-2"><Badge tone={e.reviewOutcome === 'closed' ? 'ok' : 'danger'}>{e.reviewOutcome === 'closed' ? 'أُغلقت' : 'أُعيدت'}</Badge> {e.reviewNote}</p>}
              </li>
            ))}
          </ul>
        )}
      </Card>
      {isOwner && ['open', 'in_progress', 'blocked'].includes(t.status) && (
        <Card title="رفع دليل الإنجاز">
          <textarea className="w-full rounded-lg border border-navy/20 p-3 text-sm" rows={3} placeholder="صف ما أُنجز" value={note} onChange={(e) => setNote(e.target.value)} />
          <div className="mt-3 flex gap-2">
            <Button disabled={note.trim().length < 10} onClick={() => run(async () => { await post(`/api/tasks/${id}/evidence`, { note }); setNote(''); })}>رفع للمراجعة</Button>
            {t.status !== 'in_progress' && <Button variant="ghost" onClick={() => run(() => put(`/api/tasks/${id}/status`, { status: 'in_progress' }))}>بدء التنفيذ</Button>}
          </div>
        </Card>
      )}
      {!isOwner && t.status === 'pending_review' && me.permissions.includes(5) && (
        <Card title="مراجعة الإنجاز">
          <textarea className="w-full rounded-lg border border-navy/20 p-3 text-sm" rows={2} placeholder="ملاحظة المراجعة (اختياري)" value={reviewNote} onChange={(e) => setReviewNote(e.target.value)} />
          <div className="mt-3 flex gap-2">
            <Button onClick={() => run(() => post(`/api/tasks/${id}/review`, { outcome: 'close', note: reviewNote }))}>إغلاق المهمة</Button>
            <Button variant="ghost" onClick={() => run(() => post(`/api/tasks/${id}/review`, { outcome: 'reject', note: reviewNote }))}>إعادة للمسؤول</Button>
          </div>
        </Card>
      )}
    </div>
  );
}
