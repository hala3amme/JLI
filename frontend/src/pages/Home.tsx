import { useAuth } from '../lib/auth';
import { useReference } from '../lib/reference';
import { Badge, Card } from '../components/ui';

export default function Home() {
  const { me } = useAuth();
  const { keyName, committeeName, roleName } = useReference();
  if (!me) return null;
  return (
    <div className="max-w-4xl space-y-6">
      <h1 className="text-2xl font-bold">مرحباً، {me.fullNameAr}</h1>
      <Card title="مطلوب منك الآن">
        <p className="text-sm text-navy/70">لا توجد إجراءات بانتظارك. ستظهر هنا المحاضر والمهام والطلبات التي تنتظر ضغطة زر منك عند اكتمال مراحل المنصة التالية.</p>
      </Card>
      <Card title="موقعك وصلاحياتك">
        <div className="mb-4 flex flex-wrap gap-2">
          {me.memberships.map((m) => (
            <Badge key={m.committeeCode + m.role} tone="gold">{m.committeeCode === '*' ? '' : committeeName(m.committeeCode) + ' · '}{roleName(m.role)}</Badge>
          ))}
        </div>
        {me.permissions.length ? (
          <ul className="list-inside list-disc space-y-1 text-sm">
            {me.permissions.map((k) => <li key={k}>{keyName(k)}</li>)}
          </ul>
        ) : (
          <p className="text-sm text-navy/70">لم تُمنح أي مفتاح صلاحية بعد.</p>
        )}
      </Card>
    </div>
  );
}
