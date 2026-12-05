import { Harness, boot, seedMember, seedSecretariat, signIn } from './helpers';

let h: Harness;
let admin: string;
beforeAll(async () => {
  h = await boot();
  await seedSecretariat(h.pool);
  admin = await signIn(h, 'admin');
});
afterAll(() => h.close());

describe('append-only storage', () => {
  it('refuses UPDATE, DELETE and TRUNCATE at the database level', async () => {
    await expect(h.pool.query(`UPDATE audit_logs SET action_type = 'x'`)).rejects.toThrow(/append-only/);
    await expect(h.pool.query(`DELETE FROM audit_logs`)).rejects.toThrow(/append-only/);
    await expect(h.pool.query(`TRUNCATE audit_logs`)).rejects.toThrow(/append-only/);
  });

  it('chains each row to the one before it', async () => {
    const rows = (await h.pool.query(`SELECT seq, prev_hash, row_hash FROM audit_logs ORDER BY seq`)).rows;
    expect(rows.length).toBeGreaterThan(2);
    expect(rows[0].prev_hash).toBe('GENESIS');
    for (let i = 1; i < rows.length; i++) expect(rows[i].prev_hash).toBe(rows[i - 1].row_hash);
    expect(new Set(rows.map((r) => r.row_hash)).size).toBe(rows.length);
  });

  it('keeps the chain intact under concurrent writes', async () => {
    const id = (await h.pool.query(`SELECT id FROM members WHERE username='admin'`)).rows[0].id;
    await Promise.all(Array.from({ length: 20 }, (_, i) => h.pool.query(`INSERT INTO audit_logs (actor_id, action_type, details_json) VALUES ($1,'test.concurrent',$2)`, [id, JSON.stringify({ i })])));
    expect((await h.call('GET', '/api/audit/verify', undefined, admin)).body.ok).toBe(true);
  });
});

describe('reading the log', () => {
  it('lists newest first with the actor, and records that it was read', async () => {
    const r = await h.call('GET', '/api/audit', undefined, admin);
    expect(r.status).toBe(200);
    expect(r.body[0].seq).toBeGreaterThan(r.body[r.body.length - 1].seq);
    expect(r.body[0]).toMatchObject({ actorUsername: 'admin', actorName: expect.any(String) });
    const again = await h.call('GET', '/api/audit', undefined, admin);
    expect(again.body.some((e: any) => e.action === 'audit.viewed')).toBe(true);
  });

  it('filters by actor and action, and pages with before', async () => {
    const other = await seedMember(h.pool, { username: 'other' });
    await h.pool.query(`INSERT INTO audit_logs (actor_id, action_type, details_json) VALUES ($1,'test.other','{}')`, [other]);
    const byActor = await h.call('GET', `/api/audit?actor=${other}`, undefined, admin);
    expect(byActor.body.map((e: any) => e.action)).toEqual(['test.other']);
    const byAction = await h.call('GET', '/api/audit?action=test.concurrent', undefined, admin);
    expect(byAction.body).toHaveLength(20);
    const all = (await h.call('GET', '/api/audit', undefined, admin)).body;
    const older = await h.call('GET', `/api/audit?before=${all[5].seq}`, undefined, admin);
    expect(older.body.every((e: any) => e.seq < all[5].seq)).toBe(true);
  });

  it('caps a page at 100 rows', async () => {
    const id = (await h.pool.query(`SELECT id FROM members WHERE username='admin'`)).rows[0].id;
    await h.pool.query(`INSERT INTO audit_logs (actor_id, action_type, details_json) SELECT $1,'test.bulk','{}' FROM generate_series(1,120)`, [id]);
    expect((await h.call('GET', '/api/audit', undefined, admin)).body).toHaveLength(100);
  });
});

describe('request fingerprints', () => {
  it('logs state-changing requests, successful or not, but not reads', async () => {
    const count = async () => (await h.pool.query(`SELECT COUNT(*)::int n FROM audit_logs WHERE action_type='api.request'`)).rows[0].n;
    const before = await count();
    await h.call('GET', '/api/members', undefined, admin);
    expect(await count()).toBe(before);
    await h.call('POST', '/api/members', { bad: true }, admin);
    await h.call('POST', '/api/members/11111111-1111-4111-8111-111111111111/unfreeze', {}, admin);
    const rows = (await h.pool.query(`SELECT details_json FROM audit_logs WHERE action_type='api.request' ORDER BY seq DESC LIMIT 2`)).rows;
    expect(rows.map((r) => r.details_json.status).sort()).toEqual([400, 404]);
    expect(await count()).toBe(before + 2);
  });

  it('does not record anything for anonymous requests', async () => {
    const before = (await h.pool.query(`SELECT COUNT(*)::int n FROM audit_logs`)).rows[0].n;
    await h.call('POST', '/api/members', {});
    expect((await h.pool.query(`SELECT COUNT(*)::int n FROM audit_logs`)).rows[0].n).toBe(before);
  });
});

describe('tamper detection', () => {
  it('reports a healthy chain, then catches an edited row and a removed row', async () => {
    const ok = await h.call('GET', '/api/audit/verify', undefined, admin);
    expect(ok.body).toMatchObject({ ok: true, broken: 0 });
    await h.pool.query('ALTER TABLE audit_logs DISABLE TRIGGER audit_logs_no_update');
    await h.pool.query(`UPDATE audit_logs SET details_json = '{"forged":true}' WHERE seq = (SELECT MIN(seq) + 2 FROM audit_logs)`);
    const edited = await h.call('GET', '/api/audit/verify', undefined, admin);
    expect(edited.body.ok).toBe(false);
    expect(edited.body.broken).toBeGreaterThanOrEqual(1);
    await h.pool.query(`DELETE FROM audit_logs WHERE seq = (SELECT MIN(seq) + 4 FROM audit_logs)`);
    const removed = await h.call('GET', '/api/audit/verify', undefined, admin);
    expect(removed.body.broken).toBeGreaterThan(edited.body.broken);
    await h.pool.query('ALTER TABLE audit_logs ENABLE TRIGGER audit_logs_no_update');
  });
});

describe('long targets', () => {
  it('truncates over-long targets instead of failing the request', async () => {
    const id = (await h.pool.query(`SELECT id FROM members WHERE username='admin'`)).rows[0].id;
    const svc = h.app.get((await import('../src/audit/audit.service')).AuditService);
    await svc.log({ actorId: id, action: 'test.long', target: 'x'.repeat(200) });
    const row = (await h.pool.query(`SELECT target_entity FROM audit_logs WHERE action_type='test.long'`)).rows[0];
    expect(row.target_entity).toHaveLength(60);
  });
});
