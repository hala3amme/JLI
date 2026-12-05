import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { get } from '../lib/api';
import { useReference } from '../lib/reference';
import { Badge, Button, Card } from '../components/ui';

interface Row {
  id: string; username: string; fullNameAr: string; status: string; totpEnrolled: boolean;
  memberships: { committeeCode: string; role: string }[];
}

export default function Members() {
  const { data } = useQuery({ queryKey: ['members'], queryFn: () => get<Row[]>('/api/members') });
  const { committeeName, roleName } = useReference();
  return (
    <div className="max-w-5xl space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">الأعضاء</h1>
        <Link to="/members/new"><Button>عضو جديد</Button></Link>
      </div>
      <Card>
        <p className="mb-3 text-xs text-navy/60">لا يُحذف أي حساب عضو أبداً؛ الحساب يُجمَّد مع بقاء سجله التاريخي.</p>
        <div className="overflow-x-auto">
          <table className="w-full text-start text-sm">
            <thead className="text-navy/60">
              <tr className="border-b border-navy/10 text-start">
                <th className="py-2 text-start font-medium">الاسم</th>
                <th className="text-start font-medium">اسم المستخدم</th>
                <th className="text-start font-medium">اللجان والأدوار</th>
                <th className="text-start font-medium">الحالة</th>
              </tr>
            </thead>
            <tbody>
              {data?.map((m) => (
                <tr key={m.id} className="border-b border-navy/5 hover:bg-light">
                  <td className="py-3"><Link className="font-medium text-support hover:underline" to={`/members/${m.id}`}>{m.fullNameAr}</Link></td>
                  <td dir="ltr" className="text-start">{m.username}</td>
                  <td className="space-x-1 space-x-reverse">
                    {m.memberships.map((x) => <Badge key={x.committeeCode + x.role}>{committeeName(x.committeeCode)} · {roleName(x.role)}</Badge>)}
                  </td>
                  <td className="space-x-1 space-x-reverse">
                    {m.status === 'frozen' ? <Badge tone="danger">مجمّد</Badge> : <Badge tone="ok">نشط</Badge>}
                    {!m.totpEnrolled && m.status === 'active' && <Badge tone="gold">لم يفعّل 2FA</Badge>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
