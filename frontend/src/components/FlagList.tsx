import { useState } from 'react';
import { FLAG_CATEGORY_AR, Flag } from '../lib/minutes';
import { Badge, Button } from './ui';

/** Red alerts from the Fidelity Guard. The committee reverts to the original or writes a formal justification. */
export default function FlagList({ flags, onResolve, readOnly }: { flags: Flag[]; readOnly?: boolean; onResolve?: (id: string, body: { action: 'revert' } | { action: 'justify'; justification: string }) => void }) {
  const [justify, setJustify] = useState<Record<string, string>>({});
  if (!flags.length) return null;
  return (
    <ul className="space-y-3">
      {flags.map((f) => (
        <li key={f.id} className={`rounded-xl border p-4 ${f.resolution ? 'border-gold bg-gold/10' : 'border-danger bg-danger/5'}`}>
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <Badge tone={f.resolution ? 'gold' : 'danger'}>{f.resolution ? 'مبرَّر رسمياً' : 'تعديل مخالف للأصل'}</Badge>
            <Badge>{FLAG_CATEGORY_AR[f.category]}</Badge>
            <span className="text-sm">{f.detail}</span>
          </div>
          <p className="text-sm"><span className="text-navy/60">المعدَّل: </span>{f.editedText}</p>
          {f.originalText && <p className="text-sm"><span className="text-navy/60">الأصل: </span>{f.originalText}</p>}
          {f.resolution && <p className="mt-2 text-sm"><span className="text-navy/60">المبرر: </span>{f.justification}</p>}
          {!f.resolution && !readOnly && onResolve && (
            <div className="mt-3 space-y-2">
              <textarea className="w-full rounded-lg border border-navy/20 p-2 text-sm" rows={2} placeholder="مبرر رسمي مكتوب يظهر لأمانة السر (١٠ أحرف على الأقل)"
                value={justify[f.id] ?? ''} onChange={(e) => setJustify({ ...justify, [f.id]: e.target.value })} />
              <div className="flex flex-wrap gap-2">
                <Button variant="ghost" onClick={() => onResolve(f.id, { action: 'revert' })}>التراجع واستعادة النص الأصلي</Button>
                <Button disabled={(justify[f.id] ?? '').trim().length < 10} onClick={() => onResolve(f.id, { action: 'justify', justification: justify[f.id] })}>إبقاء التعديل مع المبرر</Button>
              </div>
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}
