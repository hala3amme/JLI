import { Harness, boot, seedMember, seedSecretariat, signIn } from './helpers';

let h: Harness;
let admin: string;
let targetId: string;
beforeAll(async () => {
  h = await boot();
  await seedSecretariat(h.pool);
  targetId = await seedMember(h.pool, { username: 'target', memberships: [['02', 'liaison']], keys: [1, 9] });
  admin = await signIn(h, 'admin');
});
afterAll(() => h.close());

const start = (payload: unknown, cookie = admin) => h.call('POST', '/api/view-as/start', payload, cookie);
const stop = (cookie = admin) => h.call('POST', '/api/view-as/stop', {}, cookie);
const me = async (cookie = admin) => (await h.call('GET', '/api/auth/me', undefined, cookie)).body;
const log = async () => (await h.pool.query(`SELECT action_type, details_json FROM audit_logs WHERE action_type LIKE 'view_as.%' ORDER BY seq`)).rows;

describe('starting a preview', () => {
  it('is for the Secretariat only', async () => {
    await seedMember(h.pool, { username: 'nosec', keys: 'all' });
    const cookie = await signIn(h, 'nosec');
    expect((await start({ mode: 'user', targetMemberId: targetId }, cookie)).status).toBe(400);
  });

  it('validates the request', async () => {
    expect((await start({ mode: 'user' })).status).toBe(400);
    expect((await start({ mode: 'user', targetMemberId: 'nope' })).status).toBe(400);
    expect((await start({ mode: 'role', targetRole: 'king' })).status).toBe(400);
    expect((await start({ mode: 'role' })).status).toBe(400);
    expect((await start({ mode: 'user', targetMemberId: '11111111-1111-4111-8111-111111111111' })).status).toBe(404);
    const self = (await h.pool.query(`SELECT id FROM members WHERE username='admin'`)).rows[0].id;
    const r = await start({ mode: 'user', targetMemberId: self });
    expect(r.status).toBe(400);
    expect((await me()).viewAs).toBeNull();
  });
});

describe('previewing a member', () => {
  beforeAll(async () => {
    expect((await start({ mode: 'user', targetMemberId: targetId, reason: 'فحص الصلاحيات' })).status).toBe(200);
  });
  afterAll(async () => { await stop(); });

  it('shows exactly what the target would see, with the actor still known', async () => {
    const m = await me();
    expect(m.viewAs).toMatchObject({ mode: 'user', targetLabel: 'عضو target' });
    expect(m.isSecretariat).toBe(false);
    expect(m.permissions).toEqual([1, 9]);
    expect(m.memberships).toEqual([{ committeeCode: '02', role: 'liaison' }]);
    expect(m.username).toBe('admin');
  });

  it('closes Secretariat screens while previewing someone else', async () => {
    expect((await h.call('GET', '/api/members', undefined, admin)).status).toBe(403);
    expect((await h.call('GET', '/api/audit', undefined, admin)).status).toBe(403);
  });

  it('rejects every write on the server and logs the attempt', async () => {
    const attempts = [
      h.call('POST', '/api/members', { anything: true }, admin),
      h.call('PUT', `/api/members/${targetId}/permissions`, { permissions: [] }, admin),
      h.call('POST', `/api/members/${targetId}/freeze`, { reason: 'محاولة تجميد' }, admin),
      start({ mode: 'role', targetRole: 'member' }),
    ];
    for (const r of await Promise.all(attempts)) {
      expect(r.status).toBe(403);
      expect(r.body.message).toMatch(/للقراءة فقط/);
    }
    expect((await log()).filter((l) => l.action_type === 'view_as.write_blocked').length).toBeGreaterThanOrEqual(4);
    expect((await h.pool.query(`SELECT status FROM members WHERE id=$1`, [targetId])).rows[0].status).toBe('active');
  });

  it('tags every audit row written during the preview with the session id', async () => {
    const id = (await me()).viewAs.id;
    await h.call('GET', '/api/auth/me', undefined, admin);
    const rows = (await h.pool.query(`SELECT details_json FROM audit_logs WHERE action_type = 'view_as.write_blocked'`)).rows;
    expect(rows.every((r) => r.details_json.viewAsSessionId === id)).toBe(true);
  });

  it('gives the target no way to see the preview, and the history is empty for them', async () => {
    const hist = await h.call('GET', '/api/view-as/history', undefined, admin);
    expect(hist.body).toEqual([]);
  });
});

describe('ending a preview', () => {
  it('restores full access, records the duration and refuses a second stop gracefully', async () => {
    const s = await start({ mode: 'user', targetMemberId: targetId });
    expect(s.status).toBe(200);
    expect((await stop()).status).toBe(200);
    const m = await me();
    expect(m.viewAs).toBeNull();
    expect(m.isSecretariat).toBe(true);
    expect((await stop()).status).toBe(200);
    const ended = (await log()).filter((l) => l.action_type === 'view_as.ended').pop()!;
    expect(ended.details_json.durationSeconds).toBeGreaterThanOrEqual(0);
    expect((await h.pool.query(`SELECT ended_at FROM view_as_sessions ORDER BY started_at DESC LIMIT 1`)).rows[0].ended_at).not.toBeNull();
  });

  it('lists past previews for the Secretariat', async () => {
    const hist = await h.call('GET', '/api/view-as/history', undefined, admin);
    expect(hist.status).toBe(200);
    expect(hist.body.length).toBeGreaterThan(0);
    expect(hist.body[0]).toMatchObject({ mode: 'user', targetMemberId: targetId });
  });

  it('survives logout during a preview and does not leak it into the next login', async () => {
    expect((await start({ mode: 'user', targetMemberId: targetId })).status).toBe(200);
    expect((await h.call('POST', '/api/auth/logout', {}, admin)).status).toBe(200);
    admin = await signIn(h, 'admin');
    expect((await me()).viewAs).toBeNull();
  });
});

describe('previewing a role', () => {
  it('shows the role with no individual grants', async () => {
    expect((await start({ mode: 'role', targetRole: 'coordinator' })).status).toBe(200);
    const m = await me();
    expect(m.viewAs).toMatchObject({ mode: 'role', targetLabel: 'coordinator' });
    expect(m.permissions).toEqual([]);
    expect(m.memberships).toEqual([{ committeeCode: '*', role: 'coordinator' }]);
    expect(m.isSecretariat).toBe(false);
    await stop();
  });

  it('shows role previews as ended once ended elsewhere', async () => {
    expect((await start({ mode: 'role', targetRole: 'member' })).status).toBe(200);
    await h.pool.query(`UPDATE view_as_sessions SET ended_at = NOW() WHERE ended_at IS NULL`);
    expect((await me()).viewAs).toBeNull();
    await h.pool.query(`UPDATE sessions SET view_as_id = NULL`);
  });
});
