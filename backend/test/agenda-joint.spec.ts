import { Harness, approvedMinute, boot, seedMember, seedSecretariat, signIn } from './helpers';

let h: Harness;
let admin: string, c02: string, c04: string, c00: string, m02: string, m00: string, stranger: string, m04: string;
beforeAll(async () => {
  h = await boot();
  await seedSecretariat(h.pool);
  await seedMember(h.pool, { username: 'c02', memberships: [['02', 'coordinator']], keys: [1, 3, 5, 6, 7, 12, 14] });
  await seedMember(h.pool, { username: 'c04', memberships: [['04', 'deputy_coordinator']], keys: [1, 3, 5, 6, 7, 12] });
  await seedMember(h.pool, { username: 'c00', memberships: [['00', 'coordinator']], keys: [1, 3, 7] });
  await seedMember(h.pool, { username: 'm02', memberships: [['02', 'member']], keys: [6] });
  await seedMember(h.pool, { username: 'm00', memberships: [['00', 'member']], keys: [1, 3] });
  await seedMember(h.pool, { username: 'm04', memberships: [['04', 'member']], keys: [1, 3] });
  await seedMember(h.pool, { username: 'str05', memberships: [['05', 'member']], keys: [6, 7] });
  [admin, c02, c04, c00, m02, m00, stranger, m04] = await Promise.all(['admin', 'c02', 'c04', 'c00', 'm02', 'm00', 'str05', 'm04'].map((u) => signIn(h, u)));
});
afterAll(() => h.close());
const j = (m: 'GET' | 'POST', url: string, body?: unknown, cookie = c02) => h.call(m, url, body, cookie);
const GHOST = '11111111-1111-4111-8111-111111111111';

describe('agenda proposals', () => {
  let sessionId: string;
  beforeAll(async () => { sessionId = (await j('POST', '/api/agenda/sessions', { title: 'جلسة الهيئة الاولى', sessionDate: '2026-12-20' }, c00)).body.id; });

  it('are proposed by committee members with key 6, never by Board 00 itself', async () => {
    expect((await j('POST', '/api/agenda/proposals', { committeeCode: '02', title: 'اعتماد ميزانية الحملة' }, c04)).status).toBe(403);
    expect((await j('POST', '/api/agenda/proposals', { committeeCode: '02', title: 'x' })).status).toBe(400);
    const r = await j('POST', '/api/agenda/proposals', { committeeCode: '02', title: 'اعتماد ميزانية الحملة', details: 'التفاصيل' }, m02);
    expect(r.status).toBe(201);
    await seedMember(h.pool, { username: 'b00', memberships: [['00', 'member']], keys: [6] });
    expect((await j('POST', '/api/agenda/proposals', { committeeCode: '00', title: 'بند من الهيئة نفسها' }, await signIn(h, 'b00'))).status).toBe(400);
  });

  it('are visible to their committee and to coordinators, and hidden from others', async () => {
    expect((await j('GET', '/api/agenda/proposals', undefined, m02)).body).toHaveLength(1);
    expect((await j('GET', '/api/agenda/proposals', undefined, c00)).body).toHaveLength(1);
    expect((await j('GET', '/api/agenda/proposals', undefined, stranger)).body).toEqual([]);
    expect((await j('GET', '/api/agenda/proposals?status=accepted', undefined, c00)).body).toEqual([]);
  });

  it('are answered only by a coordinator with key 7', async () => {
    const id = (await j('GET', '/api/agenda/proposals', undefined, c00)).body[0].id;
    expect((await j('POST', `/api/agenda/proposals/${id}/decision`, { action: 'reject', reason: 'سبب' }, m02)).status).toBe(403);
    expect((await j('POST', `/api/agenda/proposals/${id}/decision`, { action: 'reject', reason: 'سبب' }, stranger)).status).toBe(403);
    expect((await j('POST', `/api/agenda/proposals/${GHOST}/decision`, { action: 'defer' }, c00)).status).toBe(404);
    expect((await j('POST', `/api/agenda/proposals/${id}/decision`, { action: 'maybe' }, c00)).status).toBe(400);
  });

  it('need a reason to be returned or rejected, and a planned session to be accepted', async () => {
    const id = (await j('GET', '/api/agenda/proposals', undefined, c00)).body[0].id;
    expect((await j('POST', `/api/agenda/proposals/${id}/decision`, { action: 'return' }, c00)).status).toBe(400);
    expect((await j('POST', `/api/agenda/proposals/${id}/decision`, { action: 'reject', reason: '  ' }, c00)).status).toBe(400);
    expect((await j('POST', `/api/agenda/proposals/${id}/decision`, { action: 'accept' }, c00)).status).toBe(400);
    expect((await j('POST', `/api/agenda/proposals/${id}/decision`, { action: 'accept', sessionId: GHOST }, c00)).status).toBe(400);
    expect((await j('POST', `/api/agenda/proposals/${id}/decision`, { action: 'defer' }, c00)).body.status).toBe('deferred');
    expect((await j('POST', `/api/agenda/proposals/${id}/decision`, { action: 'defer' }, c00)).status).toBe(409);
  });

  it('go into the chosen session when accepted, and appear in the session list', async () => {
    const id = (await j('POST', '/api/agenda/proposals', { committeeCode: '02', title: 'تعديل نظام العضوية', details: 'تفاصيل التعديل' }, m02)).body.id;
    expect((await j('POST', `/api/agenda/proposals/${id}/decision`, { action: 'accept', sessionId }, c00)).body.status).toBe('accepted');
    const s = (await j('GET', '/api/agenda/sessions', undefined, c00)).body;
    expect(s[0].items).toEqual([{ id, committeeCode: '02', title: 'تعديل نظام العضوية', details: 'تفاصيل التعديل' }]);
    expect((await j('GET', '/api/agenda/sessions', undefined, m00)).status).toBe(200);
    expect((await j('GET', '/api/agenda/sessions', undefined, stranger)).status).toBe(403);
    const returned = (await j('POST', '/api/agenda/proposals', { committeeCode: '02', title: 'بند ناقص' }, m02)).body.id;
    expect((await j('POST', `/api/agenda/proposals/${returned}/decision`, { action: 'return', reason: 'استكملوا المرفقات' }, c00)).body.status).toBe('returned');
    expect((await j('GET', '/api/agenda/proposals?status=returned', undefined, m02)).body[0].reason).toBe('استكملوا المرفقات');
  });

  it('are imported into the Board minute as its starting agenda', async () => {
    const m = await j('POST', '/api/minutes', { committeeCode: '00', title: 'جلسة الهيئة الاولى', meetingDate: '2026-12-20' }, m00);
    expect(m.status).toBe(201);
    expect((await j('POST', `/api/agenda/minutes/${m.body.id}/import`, { sessionId: GHOST }, m00)).status).toBe(404);
    const emptySession = (await j('POST', '/api/agenda/sessions', { title: 'جلسة فارغة', sessionDate: '2027-01-01' }, c00)).body.id;
    expect((await j('POST', `/api/agenda/minutes/${m.body.id}/import`, { sessionId: emptySession }, m00)).status).toBe(400);
    const imp = await j('POST', `/api/agenda/minutes/${m.body.id}/import`, { sessionId }, m00);
    expect(imp.status).toBe(201);
    await j('POST', `/api/minutes/${m.body.id}/extract`, {}, m00);
    expect((await j('GET', `/api/minutes/${m.body.id}`, undefined, m00)).body.rawTranscript).toContain('1. تعديل نظام العضوية (لجنة 02): تفاصيل التعديل');
    expect((await j('POST', `/api/agenda/minutes/${GHOST}/import`, { sessionId }, m00)).status).toBe(404);
    const other = (await j('POST', '/api/minutes', { committeeCode: '04', title: 'اجتماع اخر', meetingDate: '2026-12-20' }, m04)).body.id;
    expect((await j('POST', `/api/agenda/minutes/${other}/import`, { sessionId }, m04)).status).toBe(400);
  });

  it('refuses sessions from non-coordinators', async () => {
    expect((await j('POST', '/api/agenda/sessions', { title: 'جلسة', sessionDate: '2026-12-20' }, m02)).status).toBe(403);
    expect((await j('POST', '/api/agenda/sessions', { title: 'جلسة', sessionDate: 'غدا' }, c00)).status).toBe(400);
  });
});

describe('joint meetings', () => {
  let id: string;
  const when = '2026-12-15T09:00:00.000Z';
  it('are requested by the host coordinator for another, active committee', async () => {
    const body = { hostCommittee: '02', partnerCommittee: '04', title: 'حملة التوعية المشتركة', proposedAt: when };
    expect((await j('POST', '/api/joint', body, m02)).status).toBe(403);
    expect((await j('POST', '/api/joint', body, c04)).status).toBe(403);
    expect((await j('POST', '/api/joint', { ...body, partnerCommittee: '02' })).status).toBe(400);
    expect((await j('POST', '/api/joint', { ...body, partnerCommittee: '06' })).status).toBe(409);
    expect((await j('POST', '/api/joint', { ...body, proposedAt: 'غدا' })).status).toBe(400);
    const r = await j('POST', '/api/joint', body);
    expect(r.status).toBe(201);
    id = r.body.id;
    expect((await j('GET', '/api/joint', undefined, c04)).body).toHaveLength(1);
    expect((await j('GET', '/api/joint', undefined, stranger)).body).toEqual([]);
    expect((await j('GET', `/api/joint/${id}`, undefined, stranger)).status).toBe(403);
    expect((await j('GET', `/api/joint/${GHOST}`, undefined, c04)).status).toBe(404);
  });

  it('are answered by whichever side has the turn', async () => {
    expect((await j('POST', `/api/joint/${id}/respond`, { action: 'accept' }, c02)).status).toBe(403); // host cannot answer itself
    expect((await j('POST', `/api/joint/${id}/respond`, { action: 'decline' }, c04)).status).toBe(400);
    expect((await j('POST', `/api/joint/${id}/respond`, { action: 'counter' }, c04)).status).toBe(400);
    const counter = await j('POST', `/api/joint/${id}/respond`, { action: 'counter', proposedAt: '2026-12-16T10:00:00.000Z' }, c04);
    expect(counter.body.status).toBe('awaiting_host');
    expect((await j('POST', `/api/joint/${id}/respond`, { action: 'accept' }, c04)).status).toBe(403);
    const back = await j('POST', `/api/joint/${id}/respond`, { action: 'counter', proposedAt: '2026-12-17T10:00:00.000Z' }, c02);
    expect(back.body.status).toBe('awaiting_partner');
    expect((await j('POST', `/api/joint/${id}/respond`, { action: 'accept' }, c04)).body.status).toBe('confirmed');
    expect((await j('POST', `/api/joint/${id}/respond`, { action: 'accept' }, c04)).status).toBe(409);
    const v = (await j('GET', `/api/joint/${id}`, undefined, c04)).body;
    expect(v.proposedAt).toBe('2026-12-17T10:00:00.000Z');
    expect(v.responses.map((x: any) => x.action)).toEqual(['counter', 'counter', 'accept']);
  });

  it('can be declined with a reason', async () => {
    const d = (await j('POST', '/api/joint', { hostCommittee: '02', partnerCommittee: '04', title: 'اجتماع يعتذر عنه', proposedAt: when })).body.id;
    const r = await j('POST', `/api/joint/${d}/respond`, { action: 'decline', reason: 'ارتباط مسبق' }, c04);
    expect(r.body.status).toBe('declined');
    expect((await j('GET', `/api/joint/${d}`, undefined, c02)).body.declineReason).toBe('ارتباط مسبق');
    expect((await j('POST', `/api/joint/${d}/minute`, {}, c02)).status).toBe(409);
  });

  it('gets a joint minute that needs the partner before the Secretariat sees it', async () => {
    expect((await j('POST', `/api/joint/${id}/send-to-partner`, {}, c02)).status).toBe(409);
    const m = await j('POST', `/api/joint/${id}/minute`, {}, c02);
    expect(m.status).toBe(201);
    expect((await j('POST', `/api/joint/${id}/minute`, {}, c02)).status).toBe(409);
    const mid = m.body.id;
    await j('POST', `/api/minutes/${mid}/sources/text`, { text: 'ناقش الطرفان خطة التوعية. تقرر اعتماد الخطة المشتركة.' }, c02);
    await j('POST', `/api/minutes/${mid}/extract`, {}, c02);
    await j('POST', `/api/minutes/${mid}/lock-transcript`, {}, c02);
    // not yet approved by the partner
    const early = await j('POST', `/api/minutes/${mid}/submit`, {}, c02);
    expect(early.status).toBe(409);
    expect(early.body.message).toMatch(/اللجنة الشريكة/);
    // the partner can already read it, a stranger cannot
    expect((await j('GET', `/api/minutes/${mid}`, undefined, c04)).status).toBe(200);
    expect((await j('GET', '/api/minutes', undefined, c04)).body.some((x: any) => x.id === mid)).toBe(true);
    expect((await j('GET', `/api/minutes/${mid}`, undefined, stranger)).status).toBe(403);
    expect((await j('POST', `/api/joint/${id}/send-to-partner`, {}, c04)).status).toBe(403);
    expect((await j('POST', `/api/joint/${id}/send-to-partner`, {}, c02)).status).toBe(200);
    expect((await j('POST', `/api/joint/${id}/send-to-partner`, {}, c02)).status).toBe(409);
  });

  it('are reviewed by the partner: return, then approve', async () => {
    expect((await j('POST', `/api/joint/${id}/review`, { action: 'approve' }, c02)).status).toBe(403);
    expect((await j('POST', `/api/joint/${id}/review`, { action: 'return' }, c04)).status).toBe(400);
    expect((await j('POST', `/api/joint/${id}/review`, { action: 'return', comments: 'اضيفوا مداخلة اللجنة' }, c04)).body.partnerReview).toBe('returned');
    expect((await j('POST', `/api/joint/${id}/review`, { action: 'approve' }, c04)).status).toBe(409);
    expect((await j('GET', `/api/joint/${id}`, undefined, c02)).body.partnerReviewComments).toBe('اضيفوا مداخلة اللجنة');
    await j('POST', `/api/joint/${id}/send-to-partner`, {}, c02);
    expect((await j('POST', `/api/joint/${id}/review`, { action: 'approve' }, c04)).body.partnerReview).toBe('approved');
    const mid = (await j('GET', `/api/joint/${id}`, undefined, c02)).body.minuteId;
    expect((await j('POST', `/api/minutes/${mid}/submit`, {}, c02)).status).toBe(200);
    expect((await j('POST', `/api/minutes/${mid}/approve`, {}, admin)).status).toBe(200);
    // archived for both committees
    expect((await j('GET', `/api/minutes/${mid}/versions/v1.0`, undefined, c04)).status).toBe(200);
  });

  it('can be escalated to the Secretariat when the committees disagree', async () => {
    const e = (await j('POST', '/api/joint', { hostCommittee: '02', partnerCommittee: '04', title: 'اجتماع فيه خلاف', proposedAt: when })).body.id;
    await j('POST', `/api/joint/${e}/respond`, { action: 'accept' }, c04);
    const mid = (await j('POST', `/api/joint/${e}/minute`, {}, c02)).body.id;
    await j('POST', `/api/minutes/${mid}/sources/text`, { text: 'ناقش الطرفان الخلاف حول الميزانية بالتفصيل.' }, c02);
    await j('POST', `/api/minutes/${mid}/extract`, {}, c02);
    await j('POST', `/api/minutes/${mid}/lock-transcript`, {}, c02);
    await j('POST', `/api/joint/${e}/send-to-partner`, {}, c02);
    expect((await j('POST', `/api/joint/${e}/review`, { action: 'escalate', comments: 'خلاف على الارقام' }, c04)).body.partnerReview).toBe('escalated');
    expect((await j('POST', `/api/minutes/${mid}/submit`, {}, c02)).status).toBe(200);
  });
});
