import { REVIEW_INTERVAL_LABELS_AR, REVIEW_INTERVALS, SECRETARIAT_ONLY_KEYS } from '@jli/shared';
import type { PermissionGrantInput } from '@jli/shared';
import { useReference } from '../lib/reference';
import { Badge } from './ui';

export interface GrantState {
  isEnabled: boolean;
  durationMode: 'permanent' | 'temporary';
  expiresAt: string; // yyyy-mm-dd
  reviewInterval: (typeof REVIEW_INTERVALS)[number];
}
export type GrantMap = Record<number, GrantState>;

export const emptyGrants = (): GrantMap =>
  Object.fromEntries(Array.from({ length: 15 }, (_, i) => [i + 1, { isEnabled: false, durationMode: 'permanent', expiresAt: '', reviewInterval: '1m' } as GrantState]));

export function grantsFromApi(list: { permissionKey: number; isEnabled: boolean; durationMode: string; expiresAt: string | null; reviewInterval: string | null }[]): GrantMap {
  const m = emptyGrants();
  for (const p of list) {
    m[p.permissionKey] = {
      isEnabled: p.isEnabled,
      durationMode: p.durationMode as GrantState['durationMode'],
      expiresAt: p.expiresAt ? p.expiresAt.slice(0, 10) : '',
      reviewInterval: (p.reviewInterval ?? '1m') as GrantState['reviewInterval'],
    };
  }
  return m;
}

export function grantsToPayload(m: GrantMap): PermissionGrantInput[] {
  return Object.entries(m).map(([k, g]) => ({
    permissionKey: Number(k),
    isEnabled: g.isEnabled,
    durationMode: g.durationMode,
    expiresAt: g.durationMode === 'temporary' && g.expiresAt ? new Date(`${g.expiresAt}T23:59:59`).toISOString() : null,
    reviewInterval: g.reviewInterval,
  }));
}

export default function PermissionsEditor({ value, onChange, isSecretariatMember, readOnly }: {
  value: GrantMap; onChange: (v: GrantMap) => void; isSecretariatMember: boolean; readOnly?: boolean;
}) {
  const { ref } = useReference();
  const set = (k: number, patch: Partial<GrantState>) => onChange({ ...value, [k]: { ...value[k], ...patch } });
  return (
    <ul className="divide-y divide-navy/10">
      {ref?.permissionKeys.map((p) => {
        const g = value[p.key];
        const secretariatOnly = (SECRETARIAT_ONLY_KEYS as number[]).includes(p.key);
        const blocked = secretariatOnly && !isSecretariatMember;
        return (
          <li key={p.key} className="flex flex-wrap items-center gap-3 py-3">
            <label className="flex min-w-0 flex-1 items-center gap-3">
              <input type="checkbox" className="h-5 w-5 accent-[#d8af5c]" checked={g.isEnabled && !blocked} disabled={readOnly || blocked}
                onChange={(e) => set(p.key, { isEnabled: e.target.checked })} />
              <span className="text-sm"><span className="text-navy/50" dir="ltr">{p.key}. </span>{p.nameAr}</span>
            </label>
            {p.conditional && <Badge tone="gold">مقفل شرطياً</Badge>}
            {secretariatOnly && <Badge>لأمانة السر حصراً</Badge>}
            {g.isEnabled && !blocked && (
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <select className="rounded border border-navy/20 bg-white px-2 py-1" disabled={readOnly} value={g.durationMode}
                  onChange={(e) => set(p.key, { durationMode: e.target.value as GrantState['durationMode'] })}>
                  <option value="permanent">دائمة</option>
                  <option value="temporary">مؤقتة</option>
                </select>
                {g.durationMode === 'temporary' && (
                  <input type="date" className="rounded border border-navy/20 px-2 py-1" disabled={readOnly} value={g.expiresAt} onChange={(e) => set(p.key, { expiresAt: e.target.value })} />
                )}
                <select className="rounded border border-navy/20 bg-white px-2 py-1" disabled={readOnly} value={g.reviewInterval}
                  onChange={(e) => set(p.key, { reviewInterval: e.target.value as GrantState['reviewInterval'] })}>
                  {REVIEW_INTERVALS.map((r) => <option key={r} value={r}>مراجعة {REVIEW_INTERVAL_LABELS_AR[r]}</option>)}
                </select>
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
