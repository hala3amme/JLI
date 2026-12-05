import { APPROVAL_STATUS_AR } from '@jli/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Badge, Button, Card, ErrorText, Field } from '../components/ui';
import { get, post } from '../lib/api';
import { useAuth } from '../lib/auth';
import { formatDate } from '../lib/format';
import { MinuteRow } from '../lib/minutes';
import { useReference } from '../lib/reference';

export default function Minutes() {
  const { me } = useAuth();
  const { ref, committeeName } = useReference();
  const nav = useNavigate();
  const { data } = useQuery({ queryKey: ['minutes'], queryFn: () => get<MinuteRow[]>('/api/minutes') });
  const mine = ref?.committees.filter((c) => !c.suspended && me?.memberships.some((m) => m.committeeCode === c.code)) ?? [];
  const canCreate = !!me?.permissions.includes(1) && mine.length > 0;
  const [open, setOpen] = useState(false);
  const [committeeCode, setCommittee] = useState('');
  const [title, setTitle] = useState('');
  const [meetingDate, setDate] = useState(new Date().toISOString().slice(0, 10));
  const create = useMutation({
    mutationFn: () => post<{ id: string }>('/api/minutes', { committeeCode: committeeCode || mine[0].code, title, meetingDate }),
    onSuccess: (r) => nav(`/minutes/${r.id}`),
  });

  return (
    <div className="max-w-5xl space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">المحاضر</h1>
        {canCreate && <Button onClick={() => setOpen(!open)}>محضر جديد</Button>}
      </div>
      {open && (
        <Card title="محضر اجتماع جديد">
          <div className="grid gap-4 sm:grid-cols-3">
            <label className="block text-sm"><span className="mb-1 block font-medium">اللجنة</span>
              <select className="w-full rounded-lg border border-navy/20 bg-white px-3 py-2" value={committeeCode || mine[0]?.code} onChange={(e) => setCommittee(e.target.value)}>
                {mine.map((c) => <option key={c.code} value={c.code}>{c.nameAr}</option>)}
              </select>
            </label>
            <Field label="عنوان الاجتماع" value={title} onChange={(e) => setTitle(e.target.value)} />
            <Field label="تاريخ الاجتماع" type="date" value={meetingDate} onChange={(e) => setDate(e.target.value)} />
          </div>
          <ErrorText>{(create.error as Error | null)?.message}</ErrorText>
          <div className="mt-4"><Button disabled={title.trim().length < 3 || create.isPending} onClick={() => create.mutate()}>ابدأ المعالج</Button></div>
        </Card>
      )}
      <Card>
        {!data?.length ? <p className="text-sm text-navy/70">لا توجد محاضر بعد.</p> : (
          <table className="w-full text-sm">
            <thead className="text-navy/60"><tr className="border-b border-navy/10">
              <th className="py-2 text-start font-medium">الاجتماع</th><th className="text-start font-medium">اللجنة</th>
              <th className="text-start font-medium">التاريخ</th><th className="text-start font-medium">الحالة</th>
            </tr></thead>
            <tbody>
              {data.map((m) => (
                <tr key={m.id} className="border-b border-navy/5 hover:bg-light">
                  <td className="py-3"><Link className="font-medium text-support hover:underline" to={`/minutes/${m.id}`}>{m.title}</Link><span dir="ltr" className="block text-xs text-navy/50">{m.meetingRef}</span></td>
                  <td>{committeeName(m.committeeCode)}</td>
                  <td>{formatDate(m.meetingDate)}</td>
                  <td><Badge tone={m.approvalStatus === 'locked_published' ? 'ok' : m.approvalStatus === 'draft' ? 'navy' : 'gold'}>{APPROVAL_STATUS_AR[m.approvalStatus]} · {m.versionNumber}</Badge></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}
