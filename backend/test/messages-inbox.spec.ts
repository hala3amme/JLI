import { Harness, approvedMinute, boot, seedMember, seedSecretariat, signIn } from './helpers';

let h: Harness;
let admin: string, c02: string, m02: string, c04: string, m04: string, stranger: string, nokey: string;
beforeAll(async () => {
  h = await boot();
  await seedSecretariat(h.pool);
  await seedMember(h.pool, { username: 'c02', memberships: [['02', 'coordinator']], keys: [1, 3, 5, 6, 7, 12, 14] });
  await seedMember(h.pool, { username: 'm02', memberships: [['02', 'member']], keys: [12, 5] });
  await seedMember(h.pool, { username: 'c04', memberships: [['04', 'coordinator']], keys: [1, 3, 5, 7, 12] });
  await seedMember(h.pool, { username: 'm04', memberships: [['04', 'member']], keys: [] });
  await seedMember(h.pool, { username: 'str05', memberships: [['05', 'member']], keys: [12] });
  await seedMember(h.pool, { username: 'nokey', memberships: [['02', 'member']], keys: [] });
  [admin, c02, m02, c04, m04, stranger, nokey] = await Promise.all(['admin', 'c02', 'm02', 'c04', 'm04', 'str05', 'nokey'].map((u) => signIn(h, u)));
});
afterAll(() => h.close());
const j = (m: 'GET' | 'POST', url: string, body?: unknown, cookie = c02) => h.call(m, url, body, cookie);
const GHOST = '11111111-1111-4111-8111-111111111111';

describe('private channels between committees', () => {
  let threadId: string;
  it('are written to by members with key 12 on behalf of their own committee', async () => {
    expect((await j('POST', '/api/messages/to/04', { fromCommittee: '02', body: 'مرحبا' }, nokey)).status).toBe(403);
    expect((await j('POST', '/api/messages/to/04', { fromCommittee: '04', body: 'مرحبا' }, m02)).status).toBe(403);
    expect((await j('POST', '/api/messages/to/02', { fromCommittee: '02', body: 'مرحبا' }, m02)).status).toBe(400);
    expect((await j('POST', '/api/messages/to/06', { fromCommittee: '02', body: 'مرحبا' }, m02)).status).toBe(400);
    expect((await j('POST', '/api/messages/to/04', { fromCommittee: '02', body: '   ' }, m02)).status).toBe(400);
    const a = await j('POST', '/api/messages/to/04', { fromCommittee: '02', body: 'نقترح اجتماعا مشتركا الاسبوع القادم' }, m02);
    expect(a.status).toBe(201);
    threadId = a.body.threadId;
    const b = await j('POST', '/api/messages/to/02', { fromCommittee: '04', body: 'موافقون، ما الموعد؟' }, c04);
    expect(b.body.threadId).toBe(threadId); // same thread whichever side starts it
  });

  it('are readable by both committees only', async () => {
    const t = (await j('GET', `/api/messages/threads/${threadId}`, undefined, m04)).body;
    expect(t.messages.map((x: any) => x.body)).toEqual(['نقترح اجتماعا مشتركا الاسبوع القادم', 'موافقون، ما الموعد؟']);
    expect(t.masked).toBe(false);
    expect((await j('GET', `/api/messages/threads/${threadId}`, undefined, stranger)).status).toBe(403);
    expect((await j('GET', `/api/messages/threads/${GHOST}`, undefined, c02)).status).toBe(404);
    expect((await j('GET', '/api/messages/threads', undefined, c02)).body).toMatchObject([{ id: threadId, committeeA: '02', committeeB: '04', count: 2 }]);
    expect((await j('GET', '/api/messages/threads', undefined, stranger)).body).toEqual([]);
    expect((await j('GET', '/api/messages/threads', undefined, admin)).body).toEqual([]);
  });

  it('keep the content out of the audit log and cannot be edited or deleted', async () => {
    const logged = (await h.pool.query(`SELECT details_json FROM audit_logs WHERE action_type='message.sent'`)).rows;
    expect(logged.length).toBe(2);
    expect(JSON.stringify(logged)).not.toContain('اجتماعا مشتركا');
    await expect(h.pool.query(`UPDATE messages SET body='x'`)).rejects.toThrow(/append-only/);
    await expect(h.pool.query(`DELETE FROM messages`)).rejects.toThrow(/append-only/);
  });

  it('are closed to the Secretariat until a coordinator of either committee grants an access permit', async () => {
    const closed = await j('GET', `/api/messages/threads/${threadId}`, undefined, admin);
    expect(closed.status).toBe(403);
    expect(closed.body.message).toMatch(/إذن اطلاع/);
    expect((await j('POST', `/api/messages/threads/${threadId}/access-requests`, { reason: 'قصير' }, admin)).status).toBe(400);
    expect((await j('POST', `/api/messages/threads/${threadId}/access-requests`, { reason: 'شكوى رسمية بحاجة للتحقق' }, c02)).status).toBe(403); // not Secretariat
    expect((await j('POST', `/api/messages/threads/${threadId}/access-requests`, { reason: 'شكوى رسمية بحاجة للتحقق' }, admin)).status).toBe(201);
    expect((await j('POST', `/api/messages/threads/${threadId}/access-requests`, { reason: 'طلب ثان للمحادثة نفسها' }, admin)).status).toBe(409);
    expect((await j('GET', `/api/messages/threads/${threadId}`, undefined, admin)).status).toBe(403); // pending is not approval
    const pending = (await j('GET', '/api/messages/access-requests/pending', undefined, c04)).body;
    expect(pending).toHaveLength(1);
    expect((await j('GET', '/api/messages/access-requests/pending', undefined, m04)).body).toEqual([]);
    expect((await j('POST', `/api/messages/access-requests/${pending[0].id}/decision`, { approve: true }, m02)).status).toBe(403);
    expect((await j('POST', `/api/messages/access-requests/${pending[0].id}/decision`, { approve: true }, stranger)).status).toBe(403);
    expect((await j('POST', `/api/messages/access-requests/${GHOST}/decision`, { approve: true }, c04)).status).toBe(404);
    expect((await j('POST', `/api/messages/access-requests/${pending[0].id}/decision`, { approve: 'yes' }, c04)).status).toBe(400);
    expect((await j('POST', `/api/messages/access-requests/${pending[0].id}/decision`, { approve: true }, c04)).status).toBe(200);
    expect((await j('POST', `/api/messages/access-requests/${pending[0].id}/decision`, { approve: true }, c04)).status).toBe(409);
    const open = await j('GET', `/api/messages/threads/${threadId}`, undefined, admin);
    expect(open.status).toBe(200);
    expect(open.body.messages).toHaveLength(2);
    expect((await h.pool.query(`SELECT action_type FROM audit_logs WHERE action_type LIKE 'message.%' AND action_type <> 'message.sent' ORDER BY seq`)).rows.map((r) => r.action_type)).toEqual(['message.access_requested', 'message.access_approved', 'message.read_with_permit']);
  });

  it('stop being readable when the permit expires or is rejected', async () => {
    await h.pool.query(`UPDATE access_permits SET expires_at = NOW() - INTERVAL '1 minute'`);
    expect((await j('GET', `/api/messages/threads/${threadId}`, undefined, admin)).status).toBe(403);
    const r = await j('POST', `/api/messages/threads/${threadId}/access-requests`, { reason: 'طلب جديد بعد انتهاء الاذن' }, admin);
    expect((await j('POST', `/api/messages/access-requests/${r.body.id}/decision`, { approve: false }, c02)).status).toBe(200);
    expect((await j('GET', `/api/messages/threads/${threadId}`, undefined, admin)).status).toBe(403);
  });

  it('are masked in View As, even for a thread the previewed member belongs to', async () => {
    const m02Id = (await h.pool.query(`SELECT id FROM members WHERE username='m02'`)).rows[0].id;
    expect((await j('POST', '/api/view-as/start', { mode: 'user', targetMemberId: m02Id }, admin)).status).toBe(200);
    const t = (await j('GET', `/api/messages/threads/${threadId}`, undefined, admin)).body;
    expect(t.masked).toBe(true);
    expect(t.messages.every((x: any) => x.body.includes('محتوى محادثة خاصة محجوب'))).toBe(true);
    expect(JSON.stringify(t)).not.toContain('اجتماعا مشتركا');
    await j('POST', '/api/view-as/stop', {}, admin);
  });

  it('cannot be requested by someone already a party', async () => {
    await seedMember(h.pool, { username: 'sec02', memberships: [['03', 'secretary'], ['02', 'member']], keys: [12] });
    const both = await signIn(h, 'sec02');
    expect((await j('POST', `/api/messages/threads/${threadId}/access-requests`, { reason: 'اطلاع لا حاجة له اصلا' }, both)).status).toBe(400);
    expect((await j('GET', `/api/messages/threads/${threadId}`, undefined, both)).status).toBe(200);
  });
});

describe('thread overview for access requests', () => {
  it('lists conversations without content, for the Secretariat only, with the state of its permit', async () => {
    expect((await j('GET', '/api/messages/threads/all', undefined, c02)).status).toBe(403);
    const all = (await j('GET', '/api/messages/threads/all', undefined, admin)).body;
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ committeeA: '02', committeeB: '04', count: 2, permit: 'rejected' });
    expect(JSON.stringify(all)).not.toContain('اجتماعا');
    await h.pool.query(`UPDATE access_permits SET status = 'approved', expires_at = NOW() + INTERVAL '1 day'`);
    expect((await j('GET', '/api/messages/threads/all', undefined, admin)).body[0].permit).toBe('approved');
    await h.pool.query(`UPDATE access_permits SET expires_at = NOW() - INTERVAL '1 day'`);
    expect((await j('GET', '/api/messages/threads/all', undefined, admin)).body[0].permit).toBe('expired');
    await h.pool.query(`DELETE FROM access_permits`).catch(() => undefined);
  });
});

describe('My Action Inbox', () => {
  let minuteId: string;
  it('shows a member only what waits for them', async () => {
    expect((await j('GET', '/api/me/inbox', undefined, nokey)).body).toEqual([]);
    const taskOwner = (await h.pool.query(`SELECT id FROM members WHERE username='m02'`)).rows[0].id;
    await j('POST', '/api/tasks', { committeeCode: '02', title: 'مهمة متأخرة', ownerId: taskOwner, dueDate: '2020-01-01' }, c02);
    await j('POST', '/api/tasks', { committeeCode: '02', title: 'مهمة بلا موعد', ownerId: taskOwner }, c02);
    const mine = (await j('GET', '/api/me/inbox', undefined, m02)).body;
    expect(mine.filter((i: any) => i.kind === 'task')).toHaveLength(2);
    expect(mine.find((i: any) => i.title.includes('متأخرة')).overdue).toBe(true);
    expect(mine.find((i: any) => i.title.includes('بلا موعد')).overdue).toBe(false);
  });

  it('adds reviews, drafts and agenda items for coordinators', async () => {
    const task = (await j('GET', '/api/tasks?mine=1', undefined, m02)).body[0];
    await j('POST', `/api/tasks/${task.id}/evidence`, { note: 'تم انجاز المهمة وارفاق الدليل الكامل' }, m02);
    const draft = await j('POST', '/api/minutes', { committeeCode: '02', title: 'محضر لم يكتمل', meetingDate: '2026-12-03' }, c02);
    expect(draft.status).toBe(201);
    const ret = await j('POST', '/api/minutes', { committeeCode: '02', title: 'محضر اعيد', meetingDate: '2026-12-02' }, c02);
    await j('POST', `/api/minutes/${ret.body.id}/sources/text`, { text: 'نص الاجتماع كاملا للمحضر المعاد.' }, c02);
    await j('POST', `/api/minutes/${ret.body.id}/extract`, {}, c02);
    await j('POST', `/api/minutes/${ret.body.id}/lock-transcript`, {}, c02);
    await j('POST', `/api/minutes/${ret.body.id}/submit`, {}, c02);
    await j('POST', `/api/minutes/${ret.body.id}/return`, { comments: ['عدلوا الصياغة'] }, admin);
    await j('POST', '/api/agenda/proposals', { committeeCode: '02', title: 'بند جديد للهيئة' }, c02);
    await seedMember(h.pool, { username: 'c00', memberships: [['00', 'coordinator']], keys: [7, 12] });
    const c00 = await signIn(h, 'c00');
    const kinds = (await j('GET', '/api/me/inbox', undefined, c02)).body.map((i: any) => i.kind);
    expect(kinds).toEqual(expect.arrayContaining(['task_review', 'minute', 'agenda']));
    expect((await j('GET', '/api/me/inbox', undefined, c00)).body.map((i: any) => i.kind)).toContain('agenda');
    expect((await j('GET', '/api/me/inbox', undefined, c02)).body.filter((i: any) => i.kind === 'minute').map((i: any) => i.title).join()).toMatch(/أُعيد بتعليقات/);
    // a member cannot review their own task
    expect((await j('GET', '/api/me/inbox', undefined, m02)).body.some((i: any) => i.kind === 'task_review')).toBe(false);
  });

  it('adds joint meetings and permit requests', async () => {
    const joint = await j('POST', '/api/joint', { hostCommittee: '02', partnerCommittee: '04', title: 'اجتماع مشترك للاختبار', proposedAt: '2026-12-15T09:00:00.000Z' }, c02);
    expect(joint.status).toBe(201);
    expect((await j('GET', '/api/me/inbox', undefined, c04)).body.map((i: any) => i.title)).toContain('رد على اجتماع مشترك: اجتماع مشترك للاختبار');
    expect((await j('GET', '/api/me/inbox', undefined, c02)).body.map((i: any) => i.title)).not.toContain('رد على اجتماع مشترك: اجتماع مشترك للاختبار');
    await j('POST', `/api/joint/${joint.body.id}/respond`, { action: 'accept' }, c04);
    const mid = (await j('POST', `/api/joint/${joint.body.id}/minute`, {}, c02)).body.id;
    await j('POST', `/api/minutes/${mid}/sources/text`, { text: 'نص الاجتماع المشترك كاملا للاختبار.' }, c02);
    await j('POST', `/api/minutes/${mid}/extract`, {}, c02);
    await j('POST', `/api/minutes/${mid}/lock-transcript`, {}, c02);
    await j('POST', `/api/joint/${joint.body.id}/send-to-partner`, {}, c02);
    expect((await j('GET', '/api/me/inbox', undefined, c04)).body.map((i: any) => i.title)).toContain('اعتماد محضر مشترك: اجتماع مشترك للاختبار');
    const thread = (await j('GET', '/api/messages/threads', undefined, c02)).body[0].id;
    await j('POST', `/api/messages/threads/${thread}/access-requests`, { reason: 'تحقق من شكوى مقدمة رسميا' }, admin);
    expect((await j('GET', '/api/me/inbox', undefined, c04)).body.some((i: any) => i.kind === 'permit')).toBe(true);
    expect((await j('GET', '/api/me/inbox', undefined, m04)).body.some((i: any) => i.kind === 'permit')).toBe(false);
  });

  it('gives the Secretariat its approvals and reopen requests, with overdue marks', async () => {
    minuteId = await approvedMinute(h, c02, admin);
    await j('POST', `/api/minutes/${minuteId}/reopen-requests`, { reason: 'تبين خطأ في الارقام المعتمدة' }, c02);
    const waiting = await j('POST', '/api/minutes', { committeeCode: '02', title: 'بانتظار الاعتماد', meetingDate: '2026-12-05' }, c02);
    await j('POST', `/api/minutes/${waiting.body.id}/sources/text`, { text: 'نص الاجتماع كاملا بانتظار الاعتماد.' }, c02);
    await j('POST', `/api/minutes/${waiting.body.id}/extract`, {}, c02);
    await j('POST', `/api/minutes/${waiting.body.id}/lock-transcript`, {}, c02);
    await j('POST', `/api/minutes/${waiting.body.id}/submit`, {}, c02);
    await h.pool.query(`UPDATE meeting_minutes_pipeline SET sla_due_at = NOW() - INTERVAL '1 hour' WHERE id = $1`, [waiting.body.id]);
    const items = (await j('GET', '/api/me/inbox', undefined, admin)).body;
    expect(items.find((i: any) => i.kind === 'approval')).toMatchObject({ overdue: true, link: `/inbox/${waiting.body.id}` });
    expect(items.some((i: any) => i.kind === 'reopen')).toBe(true);
  });
});

describe('six-committee radar', () => {
  it('summarises every committee for the Secretariat only', async () => {
    expect((await j('GET', '/api/secretariat/radar', undefined, c02)).status).toBe(403);
    const r = (await j('GET', '/api/secretariat/radar', undefined, admin)).body;
    expect(r.map((x: any) => x.committeeCode)).toEqual(['00', '01', '02', '03', '04', '05', '06']);
    expect(r.find((x: any) => x.committeeCode === '06').suspended).toBe(true);
    const c = r.find((x: any) => x.committeeCode === '02');
    expect(c.openTasks).toBeGreaterThan(0);
    expect(c.minutesAwaiting).toBeGreaterThan(0);
    expect(c.minutesApproved).toBeGreaterThan(0);
    expect(c.completionPct).toBe(0);
    expect(c.sayDo).toBe(0);
    expect(r.find((x: any) => x.committeeCode === '01')).toMatchObject({ openTasks: 0, completionPct: null, sayDo: null });
  });

  it('shows completion once tasks close', async () => {
    await h.pool.query(`UPDATE tasks SET status = 'closed' WHERE committee_code = '02' AND status <> 'closed'`);
    const c = (await j('GET', '/api/secretariat/radar', undefined, admin)).body.find((x: any) => x.committeeCode === '02');
    expect(c).toMatchObject({ openTasks: 0, completionPct: 100 });
  });
});
