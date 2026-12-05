import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Badge, Button, Card } from '../components/ui';
import { get } from '../lib/api';
import { formatDateTime } from '../lib/format';

interface Entry { seq: number; at: string; actorName: string; actorUsername: string; action: string; target: string | null; details: Record<string, unknown> }

const ACTIONS_AR: Record<string, string> = {
  'auth.password_ok': 'نجاح كلمة المرور', 'auth.login_failed': 'محاولة دخول فاشلة', 'auth.login_complete': 'تسجيل دخول',
  'auth.2fa_enrolled': 'تفعيل المصادقة الثنائية', 'auth.2fa_failed': 'فشل رمز المصادقة', 'auth.logout': 'تسجيل خروج',
  'auth.password_changed': 'تغيير كلمة المرور', 'auth.recovery_code_used': 'استخدام رمز استرداد',
  'member.created': 'إنشاء عضو', 'member.permissions_changed': 'تعديل الصلاحيات', 'member.frozen': 'تجميد عضو',
  'member.unfrozen': 'إعادة تفعيل عضو', 'member.2fa_reset': 'إعادة ضبط المصادقة', 'permission.reviewed': 'مراجعة صلاحية',
  'view_as.started': 'بدء معاينة', 'view_as.ended': 'إنهاء معاينة', 'audit.viewed': 'اطلاع على السجل', 'api.request': 'طلب نظام',
};

export default function Audit() {
  const [before, setBefore] = useState<number>();
  const [verify, setVerify] = useState<{ total: number; broken: number; ok: boolean }>();
  const { data } = useQuery({ queryKey: ['audit', before], queryFn: () => get<Entry[]>(`/api/audit${before ? `?before=${before}` : ''}`) });
  return (
    <div className="max-w-6xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">سجل التدقيق</h1>
        <div className="flex items-center gap-3">
          {verify && (verify.ok
            ? <Badge tone="ok">السلسلة سليمة ({verify.total} سجل)</Badge>
            : <Badge tone="danger">تم اكتشاف تلاعب في {verify.broken} سجل</Badge>)}
          <Button variant="ghost" onClick={async () => setVerify(await get('/api/audit/verify'))}>فحص سلامة السجل</Button>
        </div>
      </div>
      <Card>
        <p className="mb-3 text-xs text-navy/60">السجل للإضافة فقط: لا يمكن تعديل أي سطر أو حذفه، وكل سطر مرتبط بالذي قبله بتوقيع رقمي.</p>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-navy/60">
              <tr className="border-b border-navy/10">
                <th className="py-2 text-start font-medium">#</th>
                <th className="text-start font-medium">الوقت</th>
                <th className="text-start font-medium">العضو</th>
                <th className="text-start font-medium">الإجراء</th>
                <th className="text-start font-medium">الهدف</th>
                <th className="text-start font-medium">تفاصيل</th>
              </tr>
            </thead>
            <tbody>
              {data?.map((e) => (
                <tr key={e.seq} className="border-b border-navy/5 align-top">
                  <td className="py-2" dir="ltr">{e.seq}</td>
                  <td className="whitespace-nowrap">{formatDateTime(e.at)}</td>
                  <td>{e.actorName}<span dir="ltr" className="block text-xs text-navy/50">{e.actorUsername}</span></td>
                  <td>{ACTIONS_AR[e.action] ?? e.action}{e.details?.viewAsSessionId ? <Badge tone="gold">أثناء معاينة</Badge> : null}</td>
                  <td dir="ltr" className="text-start text-xs">{e.target}</td>
                  <td dir="ltr" className="max-w-xs break-all text-start text-xs text-navy/60">{JSON.stringify(e.details)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {data && data.length === 100 && (
          <div className="mt-4"><Button variant="ghost" onClick={() => setBefore(data[data.length - 1].seq)}>الأقدم</Button></div>
        )}
      </Card>
    </div>
  );
}
