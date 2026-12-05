import { useParams } from 'react-router-dom';
import { useReference } from '../lib/reference';
import { Badge, Card } from '../components/ui';

export default function Committee() {
  const { code } = useParams();
  const { ref } = useReference();
  const c = ref?.committees.find((x) => x.code === code);
  if (!c) return <p>اللجنة غير موجودة.</p>;
  return (
    <div className="max-w-4xl space-y-6">
      <div className="flex items-center gap-3">
        <span className="rounded-lg bg-navy px-3 py-1 text-gold" dir="ltr">{c.code}</span>
        <h1 className="text-2xl font-bold">{c.nameAr}</h1>
        {c.suspended && <Badge tone="danger">موقوفة</Badge>}
      </div>
      {c.suspended && (
        <div className="rounded-xl border border-gold bg-gold/15 p-4 text-sm">
          هذه اللجنة موقوفة حالياً وتُفتح على وضع «التحليل والذاكرة — قراءة فقط». لا تُفعَّل إلا بموافقة مزدوجة من الهيئة الإدارية وأمانة السر.
        </div>
      )}
      <Card title="أوضاع العمل">
        <p className="text-sm text-navy/70">ستظهر هنا أوضاع العمل الثلاثة (الإدخال والتوثيق، التفاعل التنفيذي، المراجعة والتحليل) ومعالج المحضر عند تنفيذ المرحلتين الثانية والثالثة.</p>
      </Card>
    </div>
  );
}
