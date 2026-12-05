import { SECRETARIAT_COMMITTEE } from '@jli/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import PermissionsEditor, { GrantMap, emptyGrants, grantsFromApi, grantsToPayload } from '../components/PermissionsEditor';
import { Badge, Button, Card, ErrorText, Field } from '../components/ui';
import { get, post, put } from '../lib/api';
import { useReference } from '../lib/reference';

interface Detail {
  id: string; username: string; fullNameAr: string; status: string; totpEnrolled: boolean; frozenReason: string | null;
  memberships: { committeeCode: string; role: string }[];
  permissions: { permissionKey: number; isEnabled: boolean; durationMode: string; expiresAt: string | null; reviewInterval: string | null }[];
}

export default function MemberDetail() {
  const { id } = useParams();
  const qc = useQueryClient();
  const { committeeName, roleName } = useReference();
  const { data } = useQuery({ queryKey: ['member', id], queryFn: () => get<Detail>(`/api/members/${id}`) });
  const [grants, setGrants] = useState<GrantMap>(emptyGrants());
  const [reason, setReason] = useState('');
  const [msg, setMsg] = useState<string>();
  const [error, setError] = useState<string>();
  useEffect(() => { if (data) setGrants(grantsFromApi(data.permissions)); }, [data]);

  const act = useMutation({
    mutationFn: async (fn: () => Promise<unknown>) => fn(),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['member', id] }); qc.invalidateQueries({ queryKey: ['members'] }); },
    onError: (e: Error) => setError(e.message),
  });
  const run = (okMsg: string, fn: () => Promise<unknown>) => { setError(undefined); setMsg(undefined); act.mutate(async () => { await fn(); setMsg(okMsg); }); };

  if (!data) return null;
  const isSecretariat = data.memberships.some((m) => m.committeeCode === SECRETARIAT_COMMITTEE && ['secretary', 'secretary_assistant'].includes(m.role));
  return (
    <div className="max-w-4xl space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-bold">{data.fullNameAr}</h1>
        {data.status === 'frozen' ? <Badge tone="danger">مجمّد</Badge> : <Badge tone="ok">نشط</Badge>}
        <span dir="ltr" className="text-sm text-navy/60">{data.username}</span>
      </div>
      <div className="flex flex-wrap gap-2">
        {data.memberships.map((m) => <Badge key={m.committeeCode + m.role} tone="gold">{committeeName(m.committeeCode)} · {roleName(m.role)}</Badge>)}
      </div>
      {msg && <p className="rounded-lg bg-ok/10 px-3 py-2 text-sm text-ok">{msg}</p>}
      <ErrorText>{error}</ErrorText>

      <Card title="مفاتيح الصلاحيات">
        <PermissionsEditor value={grants} onChange={setGrants} isSecretariatMember={isSecretariat} />
        <div className="mt-4">
          <Button disabled={act.isPending} onClick={() => run('تم حفظ الصلاحيات وتسجيل التغيير في سجل التدقيق', () => put(`/api/members/${id}/permissions`, { permissions: grantsToPayload(grants) }))}>حفظ الصلاحيات</Button>
        </div>
      </Card>

      <Card title="إدارة الحساب">
        <div className="space-y-5">
          <div>
            <p className="mb-2 text-sm">المصادقة الثنائية: {data.totpEnrolled ? 'مفعّلة' : 'غير مفعّلة'}</p>
            <Button variant="ghost" onClick={() => run('أُعيد ضبط المصادقة؛ سيفعّلها العضو عند الدخول التالي', () => post(`/api/members/${id}/reset-2fa`))}>إعادة ضبط المصادقة الثنائية (هاتف مفقود)</Button>
          </div>
          {data.status === 'active' ? (
            <div className="space-y-2">
              <Field label="سبب التجميد (يُحفظ في السجل)" value={reason} onChange={(e) => setReason(e.target.value)} hint="لا يُحذف الحساب أبداً؛ يُجمَّد ويبقى تاريخه محفوظاً" />
              <Button variant="danger" disabled={reason.trim().length < 5} onClick={() => run('تم تجميد الحساب', () => post(`/api/members/${id}/freeze`, { reason }))}>تجميد الحساب</Button>
            </div>
          ) : (
            <div>
              <p className="mb-2 text-sm">سبب التجميد: {data.frozenReason}</p>
              <Button variant="ghost" onClick={() => run('أُعيد تفعيل الحساب', () => post(`/api/members/${id}/unfreeze`))}>إعادة تفعيل الحساب</Button>
            </div>
          )}
        </div>
      </Card>
    </div>
  );
}
