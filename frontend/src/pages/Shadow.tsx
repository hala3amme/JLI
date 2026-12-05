import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Badge, Button, Card, ErrorText } from '../components/ui';
import { get, post } from '../lib/api';
import { formatDate } from '../lib/format';
import { ShadowCommittee } from '../lib/minutes';
import { useReference } from '../lib/reference';

/** Shadow governance: anonymous meeting-quality indicators for the Secretariat. Indicators, not verdicts on people. */
export default function Shadow() {
  const { committeeName } = useReference();
  const { data, error } = useQuery({ queryKey: ['shadow'], queryFn: () => get<ShadowCommittee[]>('/api/shadow'), retry: false });
  const [tips, setTips] = useState<Record<string, string>>({});
  const inspire = useMutation({
    mutationFn: (code: string) => post<{ text: string }>(`/api/shadow/${code}/inspire`).then((r) => ({ code, text: r.text })),
    onSuccess: (r) => setTips((t) => ({ ...t, [r.code]: r.text })),
  });
  return (
    <div className="max-w-5xl space-y-6">
      <h1 className="text-2xl font-bold">حكومة الظل: جودة الاجتماعات</h1>
      <p className="text-sm text-navy/70">مؤشرات مجهّلة تُحسب من الترانسكريبت المقفل للمحاضر المعتمدة: الحسم (حصة الجمل التي انتهت بقرار أو تكليف) والتشتت (حصة الجمل البعيدة عن موضوع الاجتماع). هي مؤشرات استرشادية لا تقييم لأشخاص.</p>
      <ErrorText>{(error as Error | null)?.message}</ErrorText>
      <ErrorText>{(inspire.error as Error | null)?.message}</ErrorText>
      {data?.filter((c) => c.meetings.length > 0).map((c) => (
        <Card key={c.committeeCode} title={committeeName(c.committeeCode)} actions={<Button variant="ghost" onClick={() => inspire.mutate(c.committeeCode)}>استلهام التوصية</Button>}>
          <table className="w-full text-sm">
            <thead className="text-navy/60"><tr className="border-b border-navy/10"><th className="py-2 text-start font-medium">الاجتماع</th><th className="text-start font-medium">الجمل</th><th className="text-start font-medium">الحسم</th><th className="text-start font-medium">التشتت</th></tr></thead>
            <tbody>{c.meetings.map((m) => <tr key={m.pipelineId} className="border-b border-navy/5"><td className="py-2">{m.title} <span className="text-navy/50">{formatDate(m.date)}</span></td><td>{m.sentences}</td><td>{m.resolution}٪</td><td>{m.dispersion}٪</td></tr>)}</tbody>
          </table>
          {c.scenarios && (
            <div className="mt-3 flex flex-wrap gap-2 text-sm">
              <Badge tone="navy">متحفظ {c.scenarios.conservative}٪</Badge><Badge tone="gold">متوازن {c.scenarios.balanced}٪</Badge><Badge tone="ok">متفائل {c.scenarios.optimistic}٪</Badge>
            </div>
          )}
          {tips[c.committeeCode] && <p className="mt-3 rounded-lg bg-gold/15 p-3 text-sm">{tips[c.committeeCode]}</p>}
        </Card>
      ))}
      {data && !data.some((c) => c.meetings.length) && <Card><p className="text-sm text-navy/70">لا توجد محاضر معتمدة بعد لتحليلها.</p></Card>}
    </div>
  );
}
