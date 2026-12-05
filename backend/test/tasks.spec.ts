import { extractDecisions } from '../src/minutes/decisions';
import { Harness, approvedMinute, boot, seedMember, seedSecretariat, signIn } from './helpers';

describe('extractDecisions', () => {
  it('reads only the decisions section and classifies each line', () => {
    const text = ['ثانياً: ملخص النقاشات', 'تم تأجيل شيء في النقاش.', 'ثالثاً: القرارات', 'تقرر اعتماد الخطة.', 'تم تأجيل بند الشراكات.', 'رفض المجلس الطلب.', 'سحب العضو مقترحه.', 'قرار بلا كلمة حالة.', 'رابعاً: المهام التنفيذية', 'يتولى خالد المتابعة.'].join('\n');
    expect(extractDecisions(text).map((d) => d.status)).toEqual(['approved', 'deferred', 'rejected', 'withdrawn', 'approved']);
    expect(extractDecisions('ثالثاً: القرارات\nلا توجد قرارات مسجلة.')).toEqual([]);
    expect(extractDecisions('نص بلا اقسام')).toEqual([]);
  });
});

let h: Harness;
let admin: string, coord: string, worker: string, other: string, liaison: string, stranger: string;
let workerId: string, coordId: string;
beforeAll(async () => {
  h = await boot();
  await seedSecretariat(h.pool);
  coordId = await seedMember(h.pool, { username: 'coord02', memberships: [['02', 'coordinator']], keys: [1, 3, 5, 6, 7, 12, 14] });
  workerId = await seedMember(h.pool, { username: 'worker02', memberships: [['02', 'member']], keys: [5] });
  await seedMember(h.pool, { username: 'other02', memberships: [['02', 'member']], keys: [5] });
  await seedMember(h.pool, { username: 'liaison02', memberships: [['02', 'liaison']], keys: [5] });
  await seedMember(h.pool, { username: 'stranger05', memberships: [['05', 'member']], keys: [5] });
  [admin, coord, worker, other, liaison, stranger] = await Promise.all(['admin', 'coord02', 'worker02', 'other02', 'liaison02', 'stranger05'].map((u) => signIn(h, u)));
});
afterAll(() => h.close());
const j = (m: 'GET' | 'POST' | 'PUT', url: string, body?: unknown, cookie = coord) => h.call(m, url, body, cookie);
const mkTask = async (over: Record<string, unknown> = {}, cookie = coord) =>
  (await j('POST', '/api/tasks', { committeeCode: '02', title: 'متابعة الموردين', ownerId: workerId, ...over }, cookie));

describe('decisions from approved minutes', () => {
  let minuteId: string;
  it('are extracted when the Secretariat approves, and listed per committee', async () => {
    minuteId = await approvedMinute(h, coord, admin);
    const d = (await j('GET', '/api/decisions?committee=02')).body;
    expect(d.map((x: any) => x.status).sort()).toEqual(['approved', 'deferred', 'rejected']);
    expect(d[0]).toMatchObject({ committeeCode: '02', versionNumber: 'v1.0', meetingTitle: 'اجتماع للاختبار' });
    expect((await j('GET', '/api/decisions', undefined, stranger)).body).toEqual([]);
    expect((await j('GET', '/api/decisions?committee=02', undefined, admin)).body).toHaveLength(3);
  });

  it('are replaced, not duplicated, when a reopened minute is approved again', async () => {
    const r = await j('POST', `/api/minutes/${minuteId}/reopen-requests`, { reason: 'تعديل صياغة القرار الثالث' });
    await j('POST', `/api/reopen-requests/${r.body.id}/decision`, { approve: true }, admin);
    await j('POST', `/api/minutes/${minuteId}/submit`);
    await j('POST', `/api/minutes/${minuteId}/approve`, {}, admin);
    const d = (await j('GET', '/api/decisions?committee=02')).body;
    expect(d).toHaveLength(3);
    expect(d.every((x: any) => x.versionNumber === 'v1.1')).toBe(true);
    expect((await h.pool.query(`SELECT COUNT(*)::int n FROM decisions WHERE superseded_at IS NOT NULL`)).rows[0].n).toBe(3);
  });
});

describe('creating tasks', () => {
  it('needs key 5, committee membership and an active owner from the same committee', async () => {
    expect((await mkTask({}, stranger)).status).toBe(403);
    const noKey = await seedMember(h.pool, { username: 'nokey02', memberships: [['02', 'member']], keys: [] });
    expect(noKey).toBeTruthy();
    expect((await mkTask({}, await signIn(h, 'nokey02'))).status).toBe(403);
    const outsider = (await h.pool.query(`SELECT id FROM members WHERE username='stranger05'`)).rows[0].id;
    const bad = await mkTask({ ownerId: outsider });
    expect(bad.status).toBe(400);
    expect(bad.body.message).toMatch(/عضواً نشطاً/);
    expect((await mkTask({ title: 'x' })).status).toBe(400);
    expect((await mkTask({ ownerId: 'nope' })).status).toBe(400);
    await h.pool.query(`UPDATE members SET status='frozen' WHERE username='nokey02'`);
    expect((await mkTask({ ownerId: noKey })).status).toBe(400);
  });

  it('links to a decision of the same committee only', async () => {
    const dec = (await j('GET', '/api/decisions?committee=02')).body.find((x: any) => x.status === 'approved');
    const ok = await mkTask({ decisionId: dec.id, dueDate: '2026-12-20' });
    expect(ok.status).toBe(201);
    expect((await mkTask({ decisionId: '11111111-1111-4111-8111-111111111111' })).status).toBe(400);
    expect((await h.pool.query(`SELECT decision_id FROM tasks WHERE id=$1`, [ok.body.id])).rows[0].decision_id).toBe(dec.id);
  });
});

describe('working a task', () => {
  let id: string;
  beforeAll(async () => { id = (await mkTask({ title: 'إعداد تقرير الحملة الاعلامية' })).body.id; });

  it('shows it to its committee and the Secretariat, not to strangers', async () => {
    expect((await j('GET', `/api/tasks/${id}`, undefined, worker)).body).toMatchObject({ status: 'open', ownerName: 'عضو worker02', evidence: [] });
    expect((await j('GET', `/api/tasks/${id}`, undefined, admin)).status).toBe(200);
    expect((await j('GET', `/api/tasks/${id}`, undefined, stranger)).status).toBe(403);
    expect((await j('GET', '/api/tasks/11111111-1111-4111-8111-111111111111')).status).toBe(404);
  });

  it('lists with filters, flagging overdue work', async () => {
    const late = (await mkTask({ title: 'مهمة متأخرة جدا', dueDate: '2020-01-01' })).body.id;
    const all = (await j('GET', '/api/tasks?committee=02', undefined, worker)).body;
    expect(all.find((t: any) => t.id === late).overdue).toBe(true);
    expect(all.find((t: any) => t.id === id).overdue).toBe(false);
    expect((await j('GET', '/api/tasks?mine=1', undefined, worker)).body.every((t: any) => t.ownerName === 'عضو worker02')).toBe(true);
    expect((await j('GET', '/api/tasks?status=closed', undefined, worker)).body).toEqual([]);
    expect((await j('GET', '/api/tasks', undefined, stranger)).body.every((t: any) => t.committeeCode === '05')).toBe(true);
  });

  it('lets the owner or a key-5 holder of the committee change the status', async () => {
    expect((await j('PUT', `/api/tasks/${id}/status`, { status: 'in_progress' }, worker)).status).toBe(200);
    expect((await j('PUT', `/api/tasks/${id}/status`, { status: 'blocked' }, other)).status).toBe(200);
    expect((await j('PUT', `/api/tasks/${id}/status`, { status: 'closed' }, worker)).status).toBe(400);
    const nokey = await signIn(h, 'stranger05');
    expect((await j('PUT', `/api/tasks/${id}/status`, { status: 'open' }, nokey)).status).toBe(403);
    expect((await j('PUT', `/api/tasks/${id}/status`, { status: 'open' }, worker)).status).toBe(200);
  });

  it('records blockers, refuses loops, and keeps a task open until its blockers close', async () => {
    const a = (await mkTask({ title: 'مهمة اولى للتعطيل' })).body.id;
    const b = (await mkTask({ title: 'مهمة ثانية للتعطيل' })).body.id;
    expect((await j('POST', `/api/tasks/${a}/blockers`, { blockedByTaskId: a })).status).toBe(400);
    expect((await j('POST', `/api/tasks/${a}/blockers`, { blockedByTaskId: '11111111-1111-4111-8111-111111111111' })).status).toBe(404);
    expect((await j('POST', `/api/tasks/${a}/blockers`, { blockedByTaskId: b })).status).toBe(200);
    expect((await h.pool.query(`SELECT status FROM tasks WHERE id=$1`, [a])).rows[0].status).toBe('blocked');
    const loop = await j('POST', `/api/tasks/${b}/blockers`, { blockedByTaskId: a });
    expect(loop.status).toBe(409);
    expect((await j('GET', `/api/tasks/${a}`)).body.blockedBy).toEqual([{ id: b, title: 'مهمة ثانية للتعطيل', status: 'open' }]);
    expect((await j('GET', '/api/tasks?committee=02')).body.find((t: any) => t.id === a).hasOpenBlockers).toBe(true);
    expect((await j('POST', `/api/tasks/${a}/blockers`, { blockedByTaskId: b }, stranger)).status).toBe(403);
  });
});

describe('closing a task: evidence, AI pre-check and a human reviewer', () => {
  let id: string;
  beforeEach(async () => { id = (await mkTask({ title: 'اعداد تقرير الحملة الاعلامية' })).body.id; });

  it('only the owner submits evidence, and the AI gives advice but cannot close', async () => {
    expect((await j('POST', `/api/tasks/${id}/evidence`, { note: 'تم' }, worker)).status).toBe(400);
    expect((await j('POST', `/api/tasks/${id}/evidence`, { note: 'تم اعداد تقرير الحملة الاعلامية وارفاقه كاملا' }, other)).status).toBe(403);
    const r = await j('POST', `/api/tasks/${id}/evidence`, { note: 'تم اعداد تقرير الحملة الاعلامية وارفاقه كاملا' }, worker);
    expect(r.status).toBe(201);
    expect(r.body.aiSummary).toMatch(/القرار النهائي للمراجع البشري/);
    expect((await j('GET', `/api/tasks/${id}`)).body.status).toBe('pending_review');
    // nothing the owner or the AI does closes it
    expect((await j('POST', `/api/tasks/${id}/evidence`, { note: 'دليل ثان يحاول تجاوز المراجعة' }, worker)).status).toBe(409);
    expect((await j('PUT', `/api/tasks/${id}/status`, { status: 'open' }, worker)).status).toBe(409);
    expect((await j('POST', `/api/tasks/${id}/review`, { outcome: 'close' }, worker)).status).toBe(403);
  });

  it('flags evidence that does not look related to the task', async () => {
    const r = await j('POST', `/api/tasks/${id}/evidence`, { note: 'ذهبنا الى المطعم وتناولنا الغداء مع الاصدقاء' }, worker);
    expect(r.body.aiSummary).toMatch(/لا يظهر/);
  });

  it('is closed by a reviewer who is not the owner, or sent back with a note', async () => {
    await j('POST', `/api/tasks/${id}/evidence`, { note: 'تم اعداد تقرير الحملة الاعلامية وارفاقه كاملا' }, worker);
    expect((await j('POST', `/api/tasks/${id}/review`, { outcome: 'close' }, other)).status).toBe(403);
    expect((await j('POST', `/api/tasks/${id}/review`, { outcome: 'close' }, stranger)).status).toBe(403);
    expect((await j('POST', `/api/tasks/${id}/review`, { outcome: 'maybe' }, coord)).status).toBe(400);
    expect((await j('POST', `/api/tasks/${id}/review`, { outcome: 'reject', note: 'الدليل ناقص' }, liaison)).status).toBe(200);
    expect((await j('GET', `/api/tasks/${id}`)).body).toMatchObject({ status: 'in_progress', evidence: [{ reviewOutcome: 'rejected', reviewNote: 'الدليل ناقص' }] });
    await j('POST', `/api/tasks/${id}/evidence`, { note: 'تم اعداد تقرير الحملة الاعلامية مع المرفقات الاضافية' }, worker);
    expect((await j('POST', `/api/tasks/${id}/review`, { outcome: 'close' }, coord)).status).toBe(200);
    const v = (await j('GET', `/api/tasks/${id}`)).body;
    expect(v.status).toBe('closed');
    expect(v.evidence.map((e: any) => e.reviewOutcome)).toEqual(['rejected', 'closed']);
    expect((await j('POST', `/api/tasks/${id}/review`, { outcome: 'close' }, coord)).status).toBe(409);
    expect((await j('POST', `/api/tasks/${id}/evidence`, { note: 'دليل بعد الاغلاق للمهمة المنتهية' }, worker)).status).toBe(409);
    expect((await j('PUT', `/api/tasks/${id}/status`, { status: 'open' }, worker)).status).toBe(409);
  });

  it('cannot be closed while a blocking task is still open', async () => {
    const blocker = (await mkTask({ title: 'مهمة معلِّقة' })).body.id;
    await j('POST', `/api/tasks/${id}/blockers`, { blockedByTaskId: blocker });
    await j('POST', `/api/tasks/${id}/evidence`, { note: 'تم اعداد تقرير الحملة الاعلامية وارفاقه كاملا' }, worker);
    const r = await j('POST', `/api/tasks/${id}/review`, { outcome: 'close' }, coord);
    expect(r.status).toBe(409);
    expect(r.body.message).toMatch(/معلِّقة/);
  });

  it('lets the Secretariat review too, and reviews of tasks not under review are refused', async () => {
    expect((await j('POST', `/api/tasks/${id}/review`, { outcome: 'close' }, admin)).status).toBe(409);
    await j('POST', `/api/tasks/${id}/evidence`, { note: 'تم اعداد تقرير الحملة الاعلامية وارفاقه كاملا' }, worker);
    expect((await j('POST', `/api/tasks/${id}/review`, { outcome: 'close' }, admin)).status).toBe(200);
  });
});

describe('Say-Do ratio', () => {
  it('counts approved decisions whose linked tasks are all closed, and nothing else', async () => {
    const approved = (await j('GET', '/api/decisions?committee=02')).body.filter((d: any) => d.status === 'approved');
    expect(approved).toHaveLength(1);
    const before = (await j('GET', '/api/committees/02/say-do')).body;
    expect(before).toMatchObject({ approved: 1, ratio: 0 });
    await h.pool.query(`UPDATE tasks SET status = 'closed' WHERE decision_id = $1`, [approved[0].id]); // the earlier linked task
    const t = (await mkTask({ title: 'تنفيذ الخطة الاولى', decisionId: approved[0].id })).body.id;
    expect((await j('GET', '/api/committees/02/say-do')).body.ratio).toBe(0);
    await j('POST', `/api/tasks/${t}/evidence`, { note: 'تم تنفيذ الخطة الاولى بالكامل وتوثيق ذلك' }, worker);
    await j('POST', `/api/tasks/${t}/review`, { outcome: 'close' }, coord);
    expect((await j('GET', '/api/committees/02/say-do')).body).toMatchObject({ approved: 1, delivered: 1, ratio: 100 });
    const second = (await mkTask({ title: 'مهمة اضافية للقرار', decisionId: approved[0].id })).body.id;
    expect((await j('GET', '/api/committees/02/say-do')).body.ratio).toBe(0);
    expect(second).toBeTruthy();
  });

  it('is null for a committee with no approved decisions, and private to those who can see it', async () => {
    expect((await j('GET', '/api/committees/04/say-do', undefined, admin)).body.ratio).toBeNull();
    expect((await j('GET', '/api/committees/02/say-do', undefined, stranger)).status).toBe(403);
  });
});
