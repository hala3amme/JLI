import { Level, bucketOf, daysBetween } from '../src/planning/buckets';
import { meetingQuality, recommendation, scenarios } from '../src/shadow/quality';
import { Harness, approvedMinute, boot, seedMember, seedSecretariat, signIn } from './helpers';

describe('bucketOf', () => {
  it.each([
    ['2026-12-05', 'weekly', 'W2026-11-29', '2026-11-29', '2026-12-05'], // a Saturday: the week began Sunday
    ['2026-12-06', 'weekly', 'W2026-12-06', '2026-12-06', '2026-12-12'],
    ['2026-12-15', 'biweekly', 'H2026-12-1', '2026-12-01', '2026-12-15'],
    ['2026-12-16', 'biweekly', 'H2026-12-2', '2026-12-16', '2026-12-31'],
    ['2026-02-20', 'biweekly', 'H2026-02-2', '2026-02-16', '2026-02-28'],
    ['2026-12-31', 'monthly', 'M2026-12', '2026-12-01', '2026-12-31'],
    ['2026-05-10', 'quarterly', 'Q2026-2', '2026-04-01', '2026-06-30'],
    ['2026-12-31', 'quarterly', 'Q2026-4', '2026-10-01', '2026-12-31'],
  ] as [string, Level, string, string, string][])('puts %s in the right %s period', (date, level, key, start, end) => {
    expect(bucketOf(date, level)).toEqual({ key, start, end });
  });
  it('counts days between dates', () => {
    expect(daysBetween('2026-12-01', '2026-12-11')).toBe(10);
    expect(daysBetween('2026-12-11', '2026-12-01')).toBe(-10);
  });
});

describe('meeting quality indicators', () => {
  it('counts decisions and assignments against all sentences', () => {
    const q = meetingQuality('ناقش الأعضاء خطة الحملة الإعلامية.\nتقرر اعتماد الخطة الإعلامية.\nكلف الأستاذ خالد بمتابعة الحملة الإعلامية.\nتحدث أحدهم عن موضوع مختلف تماما كالطقس والرياضة.');
    expect(q).toMatchObject({ sentences: 4, decisionSentences: 1, taskSentences: 1, resolution: 50 });
    expect(q.dispersion).toBeGreaterThan(0);
  });
  it('handles empty and single-sentence transcripts', () => {
    expect(meetingQuality('')).toEqual({ sentences: 0, decisionSentences: 0, taskSentences: 0, dispersion: 0, resolution: 0 });
    expect(meetingQuality('تقرر اعتماد البند.')).toMatchObject({ sentences: 1, dispersion: 0, resolution: 100 });
  });
  it('turns a committee\'s history into three paths', () => {
    expect(scenarios([])).toBeNull();
    expect(scenarios([20, 40, 30])).toEqual({ conservative: 20, balanced: 30, optimistic: 40 });
  });
  it('phrases a recommendation for below-average, best and in-between meetings', () => {
    const sc = { conservative: 20, balanced: 30, optimistic: 40 };
    expect(recommendation('لجنة', 10, sc)).toMatch(/دون متوسطها/);
    expect(recommendation('لجنة', 40, sc)).toMatch(/الأعلى حسماً/);
    expect(recommendation('لجنة', 35, sc)).toMatch(/ضمن متوسطها/);
  });
});

let h: Harness;
let admin: string, c02: string, m02: string, c04: string, stranger: string;
let m02Id: string;
beforeAll(async () => {
  h = await boot();
  await seedSecretariat(h.pool);
  await seedMember(h.pool, { username: 'c02', memberships: [['02', 'coordinator']], keys: [1, 3, 5, 6, 7, 9, 14] });
  m02Id = await seedMember(h.pool, { username: 'm02', memberships: [['02', 'member']], keys: [5] });
  await seedMember(h.pool, { username: 'c04', memberships: [['04', 'coordinator']], keys: [5, 7] });
  await seedMember(h.pool, { username: 'str05', memberships: [['05', 'member']], keys: [] });
  [admin, c02, m02, c04, stranger] = await Promise.all(['admin', 'c02', 'm02', 'c04', 'str05'].map((u) => signIn(h, u)));
});
afterAll(() => h.close());
const j = (m: 'GET' | 'POST', url: string, body?: unknown, cookie = c02) => h.call(m, url, body, cookie);
const GHOST = '11111111-1111-4111-8111-111111111111';
const iso = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

describe('milestones', () => {
  it('are created by committee members with key 5 and need valid links', async () => {
    const body = { committeeCode: '02', title: 'إطلاق الحملة', level: 'monthly', plannedDate: iso(10) };
    expect((await j('POST', '/api/milestones', body, stranger)).status).toBe(403);
    expect((await j('POST', '/api/milestones', body, c04)).status).toBe(403);
    expect((await j('POST', '/api/milestones', { ...body, title: 'x' })).status).toBe(400);
    expect((await j('POST', '/api/milestones', { ...body, level: 'daily' })).status).toBe(400);
    expect((await j('POST', '/api/milestones', { ...body, decisionId: GHOST })).status).toBe(400);
    expect((await j('POST', '/api/milestones', { ...body, parentId: GHOST })).status).toBe(400);
    expect((await j('POST', '/api/milestones', { ...body, committeeCode: '06' }, admin)).status).toBe(409);
    expect((await j('POST', '/api/milestones', body)).status).toBe(201);
    expect((await j('POST', '/api/milestones', { ...body, committeeCode: '04' }, admin)).status).toBe(201); // the Secretariat plans for any committee
  });

  it('link to a decision of their own committee', async () => {
    const minute = await approvedMinute(h, c02, admin);
    const dec = (await j('GET', '/api/decisions?committee=02')).body.find((d: any) => d.status === 'approved');
    expect(minute).toBeTruthy();
    expect((await j('POST', '/api/milestones', { committeeCode: '02', title: 'تنفيذ القرار', level: 'weekly', plannedDate: iso(3), decisionId: dec.id })).status).toBe(201);
  });

  it('are listed with a state, filtered by committee, and hidden from outsiders', async () => {
    await j('POST', '/api/milestones', { committeeCode: '02', title: 'محطة قديمة', level: 'weekly', plannedDate: iso(-20) });
    const mine = (await j('GET', '/api/milestones?committee=02')).body;
    expect(mine.find((m: any) => m.title === 'محطة قديمة').state).toBe('overdue');
    expect(mine.find((m: any) => m.title === 'إطلاق الحملة').state).toBe('open');
    expect((await j('GET', '/api/milestones', undefined, stranger)).body).toEqual([]);
    expect((await j('GET', '/api/milestones?committee=04', undefined, admin)).body.every((m: any) => m.committeeCode === '04')).toBe(true);
  });

  it('are completed once, on time or late', async () => {
    const early = (await j('POST', '/api/milestones', { committeeCode: '02', title: 'محطة منجزة في وقتها', level: 'monthly', plannedDate: iso(-5) })).body.id;
    const late = (await j('POST', '/api/milestones', { committeeCode: '02', title: 'محطة منجزة متأخرة', level: 'monthly', plannedDate: iso(-12) })).body.id;
    expect((await j('POST', `/api/milestones/${early}/complete`, { actualDate: 'غدا' })).status).toBe(400);
    expect((await j('POST', `/api/milestones/${early}/complete`, { actualDate: iso(-6) }, stranger)).status).toBe(403);
    expect((await j('POST', `/api/milestones/${GHOST}/complete`, { actualDate: iso(-1) })).status).toBe(404);
    expect((await j('POST', `/api/milestones/${early}/complete`, { actualDate: iso(-6) })).status).toBe(200);
    expect((await j('POST', `/api/milestones/${early}/complete`, { actualDate: iso(-1) })).status).toBe(409);
    expect((await j('POST', `/api/milestones/${late}/complete`, { actualDate: iso(-1) })).status).toBe(200);
    const states = Object.fromEntries((await j('GET', '/api/milestones?committee=02')).body.map((m: any) => [m.title, m.state]));
    expect(states['محطة منجزة في وقتها']).toBe('done');
    expect(states['محطة منجزة متأخرة']).toBe('late');
  });
});

describe('plan versus reality timeline', () => {
  it('rejects an unknown level', async () => {
    expect((await j('GET', '/api/timeline?level=daily')).status).toBe(400);
  });
  it('counts planned, completed, on-time, late and overdue per period and lists the drift', async () => {
    const t = (await j('GET', '/api/timeline?level=monthly&committee=02')).body;
    expect(t.level).toBe('monthly');
    const planned = t.buckets.reduce((a: number, b: any) => a + b.planned, 0);
    expect(planned).toBe(3);
    expect(t.buckets.reduce((a: number, b: any) => a + b.late, 0)).toBe(1);
    expect(t.buckets.reduce((a: number, b: any) => a + b.onTime, 0)).toBe(1);
    expect(t.buckets.reduce((a: number, b: any) => a + b.completed, 0)).toBe(2);
    expect(t.drift).toEqual([expect.objectContaining({ title: 'محطة منجزة متأخرة', state: 'late', driftDays: 11 })]);
    const weekly = (await j('GET', '/api/timeline?level=weekly&committee=02')).body;
    expect(weekly.drift[0]).toMatchObject({ title: 'محطة قديمة', state: 'overdue', actualDate: null });
    expect(weekly.drift[0].driftDays).toBe(20);
    expect(weekly.buckets.every((b: any, i: number, a: any[]) => i === 0 || a[i - 1].start < b.start)).toBe(true);
    await j('POST', '/api/milestones', { committeeCode: '04', title: 'هدف ربعي', level: 'quarterly', plannedDate: iso(40) }, admin);
    const all = (await j('GET', '/api/timeline?level=quarterly', undefined, admin)).body;
    expect(all.buckets.length).toBeGreaterThan(0);
  });
});

describe('conflict detector', () => {
  it('needs key 5', async () => {
    await seedMember(h.pool, { username: 'nokey', memberships: [['02', 'member']], keys: [] });
    expect((await j('GET', '/api/conflicts', undefined, await signIn(h, 'nokey'))).status).toBe(403);
  });
  it('finds one person due twice on a day (horizontal) and a task after its milestone (vertical)', async () => {
    const day = iso(30);
    const ms = (await j('POST', '/api/milestones', { committeeCode: '02', title: 'محطة الاجتماع الكبير', level: 'monthly', plannedDate: iso(20) })).body.id;
    for (const title of ['مهمة اولى', 'مهمة ثانية']) await j('POST', '/api/tasks', { committeeCode: '02', title, ownerId: m02Id, dueDate: day, milestoneId: ms });
    const child = (await j('POST', '/api/milestones', { committeeCode: '02', title: 'محطة فرعية متأخرة', level: 'weekly', plannedDate: iso(25), parentId: ms })).body.id;
    expect(child).toBeTruthy();
    const out = (await j('GET', '/api/conflicts')).body;
    expect(out.find((c: any) => c.kind === 'horizontal' && c.items.includes('مهمة اولى'))).toMatchObject({ date: day, committeeCodes: ['02'] });
    expect(out.filter((c: any) => c.kind === 'vertical' && c.title.includes('مهمة'))).toHaveLength(2);
    expect(out.some((c: any) => c.kind === 'vertical' && c.items.includes('محطة فرعية متأخرة'))).toBe(true);
    // a coordinator of another committee does not see them, the Secretariat does
    expect((await j('GET', '/api/conflicts', undefined, c04)).body).toEqual([]);
    expect((await j('GET', '/api/conflicts', undefined, admin)).body.length).toBe(out.length);
  });
  it('finds two joint meetings of one committee within two hours', async () => {
    const at = (min: number) => new Date(Date.UTC(2027, 0, 5, 9, min)).toISOString();
    await j('POST', '/api/joint', { hostCommittee: '02', partnerCommittee: '04', title: 'اجتماع الاول', proposedAt: at(0) });
    await j('POST', '/api/joint', { hostCommittee: '02', partnerCommittee: '05', title: 'اجتماع الثاني', proposedAt: at(60) });
    await j('POST', '/api/joint', { hostCommittee: '02', partnerCommittee: '01', title: 'اجتماع بعيد', proposedAt: new Date(Date.UTC(2027, 0, 9, 9)).toISOString() });
    const out = (await j('GET', '/api/conflicts')).body.filter((c: any) => c.title.includes('مشتركان'));
    expect(out).toHaveLength(1);
    expect([...out[0].items].sort()).toEqual(['اجتماع الاول', 'اجتماع الثاني'].sort());
  });
  it('rejects a task linked to a milestone of another committee', async () => {
    const other = (await j('POST', '/api/milestones', { committeeCode: '04', title: 'محطة اخرى', level: 'weekly', plannedDate: iso(9) }, admin)).body.id;
    expect((await j('POST', '/api/tasks', { committeeCode: '02', title: 'مهمة بمحطة غريبة', ownerId: m02Id, milestoneId: other })).status).toBe(400);
  });
});
