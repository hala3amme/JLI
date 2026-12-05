import { NavLink, Outlet } from 'react-router-dom';
import { post } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useReference } from '../lib/reference';
import { Button } from './ui';

const link = ({ isActive }: { isActive: boolean }) =>
  `flex items-center gap-2 rounded-lg px-3 py-2 text-sm transition ${isActive ? 'bg-gold text-navy font-bold' : 'text-white/85 hover:bg-white/10'}`;

export default function Shell() {
  const { me, refresh } = useAuth();
  const { ref } = useReference();
  if (!me) return null;
  const viewing = me.viewAs;

  async function logout() {
    if (viewing) await post('/api/view-as/stop');
    await post('/api/auth/logout');
    await refresh();
  }
  async function stopViewAs() {
    await post('/api/view-as/stop');
    await refresh();
  }

  return (
    <div className="flex min-h-full">
      {viewing && <ViewAsOverlay label={viewing.targetLabel} actor={me.fullNameAr} onStop={stopViewAs} />}
      <aside className={`sticky flex w-64 shrink-0 flex-col bg-navy px-3 pb-4 pt-5 ${viewing ? 'top-12 h-[calc(100vh-3rem)]' : 'top-0 h-screen'}`}>
        <img src="/logo.png" alt="المبادرة الليبرالية الأردنية" className="mx-auto mb-4 w-32" />
        <nav className="flex-1 space-y-1 overflow-y-auto">
          <p className="px-3 pb-1 text-xs text-gold">البداية اليومية</p>
          <NavLink to="/" end className={link}>مطلوب منك الآن</NavLink>

          <NavLink to="/minutes" className={link}>المحاضر</NavLink>
          {(me.permissions.includes(6) || me.permissions.includes(7)) && <NavLink to="/agenda" className={link}>مركز المنسق: الأجندة</NavLink>}
          {me.permissions.includes(7) && <NavLink to="/joint" className={link}>الاجتماعات المشتركة</NavLink>}
          {me.permissions.includes(12) && <NavLink to="/messages" className={link}>المراسلات البينية</NavLink>}
          {me.permissions.includes(5) && <NavLink to="/timeline" className={link}>الخط الزمني</NavLink>}
          {me.permissions.includes(9) && <NavLink to="/reports" className={link}>التقارير</NavLink>}

          <p className="px-3 pb-1 pt-4 text-xs text-gold">مساحات العمل</p>
          {ref?.committees
            .filter((c) => me.isSecretariat || me.memberships.some((m) => m.committeeCode === c.code || m.committeeCode === '*') || me.permissions.includes(13))
            .map((c) => (
              <NavLink key={c.code} to={`/committees/${c.code}`} className={link}>
                <span className="text-gold/80" dir="ltr">{c.code}</span>
                <span className="flex-1">{c.nameAr}</span>
                {c.suspended && <span className="rounded bg-white/15 px-1.5 text-[11px]">موقوفة</span>}
              </NavLink>
            ))}

          {me.isSecretariat && (
            <>
              <p className="px-3 pb-1 pt-4 text-xs text-gold">غرفة أمانة السر</p>
              <NavLink to="/inbox" className={link}>صندوق الاعتماد</NavLink>
              <NavLink to="/members" className={link}>الأعضاء</NavLink>
              <NavLink to="/reviews" className={link}>مراجعة الصلاحيات</NavLink>
              <NavLink to="/audit" className={link}>سجل التدقيق</NavLink>
              {me.permissions.includes(10) && <NavLink to="/shadow" className={link}>حكومة الظل</NavLink>}
              {me.permissions.includes(9) && <NavLink to="/exports" className={link}>النسخة السيادية</NavLink>}
              <NavLink to="/view-as" className={link}>المعاينة بصفة عضو</NavLink>
            </>
          )}
        </nav>
        <div className="mt-3 border-t border-white/15 pt-3 text-sm text-white">
          <p className="truncate font-medium">{me.fullNameAr}</p>
          <p className="mb-2 text-xs text-white/60" dir="ltr">{me.username}</p>
          <Button variant="ghost" className="w-full border-white/30 !text-white hover:!bg-white/10" onClick={logout}>تسجيل الخروج</Button>
        </div>
      </aside>
      <main className={`min-w-0 flex-1 p-6 lg:p-8 ${viewing ? 'pt-16' : ''}`}>
        <Outlet />
      </main>
    </div>
  );
}

/** Three anti-slip layers from spec 4.2: tiled watermark, dashed amber frame, pinned exit bar. */
function ViewAsOverlay({ label, actor, onStop }: { label: string; actor: string; onStop: () => void }) {
  const text = `وضع المعاينة · ${label} · ${actor}`;
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='360' height='180'><text x='20' y='110' transform='rotate(-20 180 90)' fill='rgba(11,23,51,0.07)' font-size='20' font-family='sans-serif'>${text}</text></svg>`;
  return (
    <>
      <div aria-hidden className="pointer-events-none fixed inset-0 z-40" style={{ backgroundImage: `url("data:image/svg+xml;utf8,${encodeURIComponent(svg)}")` }} />
      <div aria-hidden className="pointer-events-none fixed inset-0 z-40 border-4 border-dashed border-amber-500" />
      <div className="fixed inset-x-0 top-0 z-50 flex items-center justify-between gap-3 bg-amber-500 px-5 py-2 text-navy shadow">
        <p className="text-sm font-bold">أنت تعاين النظام بصفة «{label}» للقراءة فقط، وكل ما تفتحه مسجّل في سجل التدقيق.</p>
        <Button onClick={onStop}>إنهاء المعاينة والعودة لحساب أمانة السر</Button>
      </div>
    </>
  );
}
