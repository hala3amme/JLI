import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, ErrorText } from '../components/ui';
import { get, post } from '../lib/api';
import { formatDateTime } from '../lib/format';
import { ExportRow } from '../lib/minutes';

/** Sovereign backup: an encrypted file of everything the institution decided and did, kept outside the platform. */
export default function Exports() {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ['exports'], queryFn: () => get<ExportRow[]>('/api/secretariat/exports') });
  const create = useMutation({ mutationFn: () => post('/api/secretariat/exports'), onSuccess: () => qc.invalidateQueries({ queryKey: ['exports'] }) });
  return (
    <div className="max-w-4xl space-y-6">
      <h1 className="text-2xl font-bold">النسخة السيادية المشفّرة</h1>
      <Card title="إنشاء نسخة جديدة" actions={<Button disabled={create.isPending} onClick={() => create.mutate()}>إنشاء نسخة</Button>}>
        <p className="text-sm text-navy/70">تشمل المحاضر المعتمدة بنسخها والقرارات والمهام والخطة والتقارير المنشورة، مشفّرة بمفتاح الخادم. لا تشمل المراسلات البينية الخاصة ولا الملفات الصوتية. نسخة PDF للقراءة المباشرة لم تُنفَّذ بعد.</p>
        <ErrorText>{(create.error as Error | null)?.message}</ErrorText>
      </Card>
      <Card title="النسخ المُنشأة">
        {!data?.length ? <p className="text-sm text-navy/70">لا توجد نسخ بعد.</p> : (
          <ul className="divide-y divide-navy/10">
            {data.map((e) => (
              <li key={e.id} className="flex flex-wrap items-center gap-3 py-3 text-sm">
                <span className="flex-1">{formatDateTime(e.createdAt)} · {e.by}<span dir="ltr" className="block break-all text-xs text-navy/50">{e.checksum}</span></span>
                <span>{Math.round(e.sizeBytes / 1024)} ك.ب</span>
                <a href={`/api/secretariat/exports/${e.id}/download`}><Button variant="ghost">تنزيل</Button></a>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
