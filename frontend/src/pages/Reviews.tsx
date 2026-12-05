import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Button, Card } from '../components/ui';
import { get, post } from '../lib/api';
import { formatDate } from '../lib/format';
import { useReference } from '../lib/reference';

interface Due { permissionId: string; memberId: string; memberName: string; permissionKey: number; dueAt: string }

export default function Reviews() {
  const qc = useQueryClient();
  const { keyName } = useReference();
  const { data } = useQuery({ queryKey: ['reviews'], queryFn: () => get<Due[]>('/api/permission-reviews/due') });
  const review = useMutation({
    mutationFn: ({ id, outcome }: { id: string; outcome: 'keep' | 'revoke' }) => post(`/api/permission-reviews/${id}`, { outcome }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['reviews'] }),
  });
  return (
    <div className="max-w-4xl space-y-6">
      <h1 className="text-2xl font-bold">المراجعة الدورية للصلاحيات</h1>
      <Card>
        {!data?.length ? (
          <p className="text-sm text-navy/70">لا توجد صلاحيات مستحقة للمراجعة الآن.</p>
        ) : (
          <ul className="divide-y divide-navy/10">
            {data.map((d) => (
              <li key={d.permissionId} className="flex flex-wrap items-center gap-3 py-3 text-sm">
                <div className="flex-1">
                  <Link className="font-medium text-support hover:underline" to={`/members/${d.memberId}`}>{d.memberName}</Link>
                  <p>{keyName(d.permissionKey)}</p>
                  <p className="text-xs text-navy/60">استحقت المراجعة في {formatDate(d.dueAt)}</p>
                </div>
                <Button variant="ghost" onClick={() => review.mutate({ id: d.permissionId, outcome: 'keep' })}>إبقاء</Button>
                <Button variant="danger" onClick={() => review.mutate({ id: d.permissionId, outcome: 'revoke' })}>سحب</Button>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
