import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Badge, Card } from '../components/ui';
import { get } from '../lib/api';
import { useAuth } from '../lib/auth';
import { formatDate } from '../lib/format';
import { InboxItem } from '../lib/minutes';
import { useReference } from '../lib/reference';

export const KIND_AR: Record<string, string> = {
  task: 'مهمة', task_review: 'مراجعة', minute: 'محضر', agenda: 'أجندة', joint: 'اجتماع مشترك', permit: 'إذن اطلاع', approval: 'اعتماد', reopen: 'إعادة فتح',
};

/** "Required of you now" (spec 2.1, group 1): only what waits for this person's button press. */
export default function Home() {
  const { me } = useAuth();
  const { keyName, committeeName, roleName } = useReference();
  const { data } = useQuery({ queryKey: ['my-inbox'], queryFn: () => get<InboxItem[]>('/api/me/inbox') });
  if (!me) return null;
  return (
    <div className="max-w-4xl space-y-6">
      <h1 className="text-2xl font-bold">مرحباً، {me.fullNameAr}</h1>
      <Card title="مطلوب منك الآن">
        {!data?.length ? (
          <p className="text-sm text-navy/70">لا توجد إجراءات بانتظارك.</p>
        ) : (
          <ul className="divide-y divide-navy/10">
            {data.map((i, n) => (
              <li key={n} className="flex flex-wrap items-center gap-3 py-3 text-sm">
                <Badge tone={i.overdue ? 'danger' : 'gold'}>{KIND_AR[i.kind] ?? i.kind}</Badge>
                <Link className="flex-1 font-medium text-support hover:underline" to={i.link}>{i.title}</Link>
                {i.dueAt && <span className={i.overdue ? 'text-danger' : 'text-navy/60'}>{formatDate(i.dueAt)}</span>}
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card title="موقعك وصلاحياتك">
        <div className="mb-4 flex flex-wrap gap-2">
          {me.memberships.map((m) => (
            <Badge key={m.committeeCode + m.role} tone="gold">{m.committeeCode === '*' ? '' : committeeName(m.committeeCode) + ' · '}{roleName(m.role)}</Badge>
          ))}
        </div>
        {me.permissions.length ? (
          <ul className="list-inside list-disc space-y-1 text-sm">{me.permissions.map((k) => <li key={k}>{keyName(k)}</li>)}</ul>
        ) : (
          <p className="text-sm text-navy/70">لم تُمنح أي مفتاح صلاحية بعد.</p>
        )}
      </Card>
    </div>
  );
}
