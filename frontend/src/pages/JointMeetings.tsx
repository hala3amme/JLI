import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Badge, Button, Card, ErrorText, Field } from '../components/ui';
import { get, post } from '../lib/api';
import { useAuth } from '../lib/auth';
import { formatDateTime } from '../lib/format';
import { COORDINATOR_ROLES, JOINT_STATUS_AR, Joint, PARTNER_REVIEW_AR } from '../lib/minutes';
import { useReference } from '../lib/reference';

/** Joint meetings in the spec's two approvals: agree the date, then approve the joint minute. */
export default function JointMeetings() {
  const { me } = useAuth();
  const { ref, committeeName } = useReference();
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ['joint'], queryFn: () => get<Joint[]>('/api/joint') });
  const myCoordinated = me?.memberships.filter((m) => COORDINATOR_ROLES.includes(m.role)).map((m) => m.committeeCode) ?? [];
  const canAct = !!me?.permissions.includes(7) && myCoordinated.length > 0;
  const [partner, setPartner] = useState('');
  const [title, setTitle] = useState('');
  const [when, setWhen] = useState('');
  const [counter, setCounter] = useState<Record<string, string>>({});
  const [comments, setComments] = useState<Record<string, string>>({});
  const [error, setError] = useState<string>();
  const run = useMutation({
    mutationFn: (fn: () => Promise<unknown>) => fn(),
    onSuccess: () => { setError(undefined); qc.invalidateQueries(); },
    onError: (e: Error) => setError(e.message),
  });
  const host = myCoordinated[0];
  return (
    <div className="max-w-5xl space-y-6">
      <h1 className="text-2xl font-bold">الاجتماعات المشتركة</h1>
      <ErrorText>{error}</ErrorText>
      {canAct && (
        <Card title="طلب اجتماع مشترك">
          <div className="grid gap-3 sm:grid-cols-4">
            <label className="block text-sm"><span className="mb-1 block font-medium">اللجنة الشريكة</span>
              <select className="w-full rounded-lg border border-navy/20 bg-white px-3 py-2" value={partner} onChange={(e) => setPartner(e.target.value)}>
                <option value="">اختر…</option>
                {ref?.committees.filter((c) => !c.suspended && c.code !== host).map((c) => <option key={c.code} value={c.code}>{c.nameAr}</option>)}
              </select>
            </label>
            <Field label="العنوان" value={title} onChange={(e) => setTitle(e.target.value)} />
            <Field label="الموعد المقترح" type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} />
            <div className="flex items-end"><Button disabled={!partner || title.trim().length < 3 || !when} onClick={() => run.mutate(() => post('/api/joint', { hostCommittee: host, partnerCommittee: partner, title, proposedAt: new Date(when).toISOString() }))}>إرسال الطلب</Button></div>
          </div>
        </Card>
      )}
      {!data?.length ? <Card><p className="text-sm text-navy/70">لا توجد اجتماعات مشتركة.</p></Card> : data.map((j) => {
        const myTurn = canAct && myCoordinated.includes(j.status === 'awaiting_partner' ? j.partnerCommittee : j.hostCommittee) && ['awaiting_partner', 'awaiting_host'].includes(j.status);
        const iAmPartner = canAct && myCoordinated.includes(j.partnerCommittee);
        const iAmHost = me?.memberships.some((m) => m.committeeCode === j.hostCommittee);
        return (
          <Card key={j.id} title={j.title} actions={<Badge tone={j.status === 'confirmed' ? 'ok' : j.status === 'declined' ? 'danger' : 'gold'}>{JOINT_STATUS_AR[j.status]}</Badge>}>
            <p className="text-sm">{committeeName(j.hostCommittee)} مع {committeeName(j.partnerCommittee)} · {formatDateTime(j.proposedAt)}</p>
            {j.declineReason && <p className="mt-1 text-sm text-danger">سبب الاعتذار: {j.declineReason}</p>}
            {myTurn && (
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <Button onClick={() => run.mutate(() => post(`/api/joint/${j.id}/respond`, { action: 'accept' }))}>قبول وتثبيت</Button>
                <input type="datetime-local" aria-label="موعد بديل" className="rounded-lg border border-navy/20 px-2 py-1.5" value={counter[j.id] ?? ''} onChange={(e) => setCounter({ ...counter, [j.id]: e.target.value })} />
                <Button variant="ghost" disabled={!counter[j.id]} onClick={() => run.mutate(() => post(`/api/joint/${j.id}/respond`, { action: 'counter', proposedAt: new Date(counter[j.id]).toISOString() }))}>اقتراح موعد آخر</Button>
                <Button variant="danger" onClick={() => { const reason = prompt('سبب الاعتذار'); if (reason) run.mutate(() => post(`/api/joint/${j.id}/respond`, { action: 'decline', reason })); }}>اعتذار بسبب</Button>
              </div>
            )}
            {j.status === 'confirmed' && (
              <div className="mt-3 space-y-2 text-sm">
                <p>المحضر المشترك: <Badge>{PARTNER_REVIEW_AR[j.partnerReview]}</Badge> {j.partnerReviewComments ? `— ${j.partnerReviewComments}` : ''}</p>
                <div className="flex flex-wrap gap-2">
                  {!j.minuteId && iAmHost && <Button variant="ghost" onClick={() => run.mutate(() => post(`/api/joint/${j.id}/minute`))}>بدء المحضر المشترك</Button>}
                  {j.minuteId && <Link to={`/minutes/${j.minuteId}`}><Button variant="ghost">فتح المحضر</Button></Link>}
                  {j.minuteId && iAmHost && ['none', 'returned'].includes(j.partnerReview) && <Button onClick={() => run.mutate(() => post(`/api/joint/${j.id}/send-to-partner`))}>إرسال للشريك للاعتماد</Button>}
                </div>
                {iAmPartner && j.partnerReview === 'pending' && (
                  <div className="flex flex-wrap items-center gap-2">
                    <input className="min-w-[12rem] flex-1 rounded-lg border border-navy/20 px-3 py-1.5" placeholder="التعديلات أو سبب الخلاف" value={comments[j.id] ?? ''} onChange={(e) => setComments({ ...comments, [j.id]: e.target.value })} />
                    <Button onClick={() => run.mutate(() => post(`/api/joint/${j.id}/review`, { action: 'approve' }))}>موافقة مشتركة</Button>
                    <Button variant="ghost" onClick={() => run.mutate(() => post(`/api/joint/${j.id}/review`, { action: 'return', comments: comments[j.id] }))}>إعادة بتعديلات</Button>
                    <Button variant="danger" onClick={() => run.mutate(() => post(`/api/joint/${j.id}/review`, { action: 'escalate', comments: comments[j.id] }))}>رفع خلاف لأمانة السر</Button>
                  </div>
                )}
              </div>
            )}
          </Card>
        );
      })}
    </div>
  );
}
