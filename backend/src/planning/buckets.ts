export type Level = 'weekly' | 'biweekly' | 'monthly' | 'quarterly';
export interface Bucket { key: string; start: string; end: string }

const iso = (d: Date) => d.toISOString().slice(0, 10);
const utc = (s: string) => new Date(`${s}T00:00:00Z`);
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86_400_000);
const lastOfMonth = (y: number, m: number) => new Date(Date.UTC(y, m + 1, 0));

/** The period a date falls in at each planning level. Weeks run Sunday to Saturday, as in Jordan. */
export function bucketOf(date: string, level: Level): Bucket {
  const d = utc(date);
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth();
  if (level === 'weekly') {
    const start = addDays(d, -d.getUTCDay());
    return { key: `W${iso(start)}`, start: iso(start), end: iso(addDays(start, 6)) };
  }
  if (level === 'biweekly') {
    const first = d.getUTCDate() <= 15;
    return { key: `H${y}-${String(m + 1).padStart(2, '0')}-${first ? 1 : 2}`, start: iso(new Date(Date.UTC(y, m, first ? 1 : 16))), end: iso(first ? new Date(Date.UTC(y, m, 15)) : lastOfMonth(y, m)) };
  }
  if (level === 'monthly') {
    return { key: `M${y}-${String(m + 1).padStart(2, '0')}`, start: iso(new Date(Date.UTC(y, m, 1))), end: iso(lastOfMonth(y, m)) };
  }
  const q = Math.floor(m / 3);
  return { key: `Q${y}-${q + 1}`, start: iso(new Date(Date.UTC(y, q * 3, 1))), end: iso(lastOfMonth(y, q * 3 + 2)) };
}

export const daysBetween = (from: string, to: string) => Math.round((utc(to).getTime() - utc(from).getTime()) / 86_400_000);
