import { Harness, boot, seedMember, seedSecretariat, signIn, validMember } from './helpers';

let h: Harness;
let admin: string;
let adminId: string;
beforeAll(async () => {
  h = await boot();
  adminId = await seedSecretariat(h.pool);
  admin = await signIn(h, 'admin');
});
afterAll(() => h.close());

const auditActions = async () => (await h.pool.query(`SELECT action_type FROM audit_logs ORDER BY seq`)).rows.map((r) => r.action_type);
const create = async (over: Record<string, unknown> = {}) => (await h.call('POST', '/api/members', validMember(over), admin));

describe('who may manage members', () => {
  it('turns away ordinary members, and members with every key but no Secretariat seat', async () => {
    await seedMember(h.pool, { username: 'plain' });
    await seedMember(h.pool, { username: 'keyed', memberships: [['01', 'coordinator']], keys: 'all' });
    for (const u of ['plain', 'keyed']) {
      const cookie = await signIn(h, u);
      for (const [m, url] of [['GET', '/api/members'], ['GET', '/api/permission-reviews/due'], ['GET', '/api/audit'], ['GET', '/api/audit/verify']] as const) {
        expect((await h.call(m, url, undefined, cookie)).status).toBe(403);
      }
      expect((await h.call('POST', '/api/members', validMember({ username: 'sneak' }), cookie)).status).toBe(403);
    }
  });

  it('accepts a secretary assistant as Secretariat', async () => {
    await seedMember(h.pool, { username: 'assistant', memberships: [['03', 'secretary_assistant']] });
    const cookie = await signIn(h, 'assistant');
    expect((await h.call('GET', '/api/members', undefined, cookie)).status).toBe(200);
  });

  it('does not count an expired Secretariat seat', async () => {
    await seedMember(h.pool, { username: 'exp', memberships: [['03', 'secretary']] });
    await h.pool.query(`UPDATE committee_memberships SET valid_to = NOW() - INTERVAL '1 day' WHERE member_id = (SELECT id FROM members WHERE username='exp')`);
    const cookie = await signIn(h, 'exp');
    expect((await h.call('GET', '/api/members', undefined, cookie)).status).toBe(403);
  });
});

describe('creating members', () => {
  it('creates a member with committees and grants, and logs it', async () => {
    const r = await create({ username: 'sara', permissions: [{ permissionKey: 1, isEnabled: true }, { permissionKey: 2, isEnabled: false }] });
    expect(r.status).toBe(201);
    const d = await h.call('GET', `/api/members/${r.body.id}`, undefined, admin);
    expect(d.body).toMatchObject({ username: 'sara', status: 'active', totpEnrolled: false });
    expect(d.body.memberships).toEqual([{ committeeCode: '02', role: 'member' }]);
    expect(d.body.permissions.filter((p: any) => p.isEnabled).map((p: any) => p.permissionKey)).toEqual([1]);
    expect(await auditActions()).toContain('member.created');
    // forced password change on first login
    const cookie = await signIn(h, 'sara', 'Initial-pass-12');
    expect((await h.call('GET', '/api/reference', undefined, cookie)).status).toBe(403);
  });

  it('lowercases usernames and refuses duplicates', async () => {
    expect((await create({ username: 'MiXed' })).status).toBe(201);
    expect((await create({ username: 'mixed' })).status).toBe(409);
  });

  it.each([
    ['short username', { username: 'ab' }],
    ['bad characters', { username: 'has space' }],
    ['short name', { fullNameAr: 'ab' }],
    ['weak initial password', { initialPassword: 'short' }],
    ['no memberships', { memberships: [] }],
    ['unknown committee', { memberships: [{ committeeCode: '09', role: 'member' }] }],
    ['unknown role', { memberships: [{ committeeCode: '02', role: 'king' }] }],
    ['key out of range', { permissions: [{ permissionKey: 16, isEnabled: true }] }],
  ])('rejects %s', async (_n, over) => {
    expect((await create({ username: 'rej' + Math.random().toString(36).slice(2, 8), ...over })).status).toBe(400);
  });

  it('refuses a temporary grant without an expiry, and duplicate keys', async () => {
    const noExpiry = await create({ username: 'tmp1', permissions: [{ permissionKey: 5, isEnabled: true, durationMode: 'temporary' }] });
    expect(noExpiry.status).toBe(400);
    expect(noExpiry.body.message).toMatch(/تاريخ انتهاء/);
    const dup = await create({ username: 'tmp2', permissions: [{ permissionKey: 5, isEnabled: true }, { permissionKey: 5, isEnabled: false }] });
    expect(dup.status).toBe(400);
    expect((await h.pool.query(`SELECT 1 FROM members WHERE username IN ('tmp1','tmp2')`)).rowCount).toBe(0);
  });

  it('keeps Secretariat-only keys 4 and 10 for Secretariat members', async () => {
    expect((await create({ username: 'k4', permissions: [{ permissionKey: 4, isEnabled: true }] })).status).toBe(400);
    expect((await create({ username: 'k10', permissions: [{ permissionKey: 10, isEnabled: true }] })).status).toBe(400);
    const ok = await create({ username: 'sec2', memberships: [{ committeeCode: '03', role: 'secretary_assistant' }], permissions: [{ permissionKey: 4, isEnabled: true }] });
    expect(ok.status).toBe(201);
  });

  it('rolls the whole creation back when any step fails', async () => {
    const before = (await h.pool.query('SELECT COUNT(*)::int AS n FROM members')).rows[0].n;
    await h.pool.query(`ALTER TABLE member_permissions ADD CONSTRAINT boom CHECK (permission_key <> 7) NOT VALID`);
    const r = await create({ username: 'atomic', permissions: [{ permissionKey: 7, isEnabled: true }] });
    await h.pool.query(`ALTER TABLE member_permissions DROP CONSTRAINT boom`);
    expect(r.status).toBe(500);
    expect((await h.pool.query('SELECT COUNT(*)::int AS n FROM members')).rows[0].n).toBe(before);
  });
});

describe('reading members', () => {
  it('lists members without the internal system account or any secrets', async () => {
    const r = await h.call('GET', '/api/members', undefined, admin);
    expect(r.status).toBe(200);
    expect(r.body.find((m: any) => m.username === 'system')).toBeUndefined();
    expect(JSON.stringify(r.body)).not.toMatch(/passwordHash|password_hash|totp_secret|argon2/i);
    expect(r.body.find((m: any) => m.username === 'admin').memberships).toEqual([{ committeeCode: '03', role: 'secretary' }]);
  });

  it('returns 404 for unknown ids and the system account, 400 for malformed ids', async () => {
    expect((await h.call('GET', '/api/members/11111111-1111-4111-8111-111111111111', undefined, admin)).status).toBe(404);
    const sys = (await h.pool.query(`SELECT id FROM members WHERE username='system'`)).rows[0].id;
    expect((await h.call('GET', `/api/members/${sys}`, undefined, admin)).status).toBe(404);
    expect((await h.call('GET', '/api/members/not-a-uuid', undefined, admin)).status).toBe(400);
  });
});

describe('permissions', () => {
  let id: string;
  beforeAll(async () => { id = await seedMember(h.pool, { username: 'pm', memberships: [['01', 'member']], keys: [1, 2] }); });

  it('replaces the grant set, turns omitted keys off rather than deleting them, and records the diff', async () => {
    const r = await h.call('PUT', `/api/members/${id}/permissions`, { permissions: [{ permissionKey: 2, isEnabled: true }, { permissionKey: 3, isEnabled: true, durationMode: 'temporary', expiresAt: new Date(Date.now() + 86_400_000).toISOString(), reviewInterval: '2w' }] }, admin);
    expect(r.status).toBe(200);
    const rows = (await h.pool.query(`SELECT permission_key, is_enabled, duration_mode, review_interval FROM member_permissions WHERE member_id=$1 ORDER BY permission_key`, [id])).rows;
    expect(rows).toEqual([
      { permission_key: 1, is_enabled: false, duration_mode: 'permanent', review_interval: '1m' },
      { permission_key: 2, is_enabled: true, duration_mode: 'permanent', review_interval: '1m' },
      { permission_key: 3, is_enabled: true, duration_mode: 'temporary', review_interval: '2w' },
    ]);
    const log = (await h.pool.query(`SELECT details_json FROM audit_logs WHERE action_type='member.permissions_changed' ORDER BY seq DESC LIMIT 1`)).rows[0].details_json;
    expect(log).toMatchObject({ before: [1, 2], after: [2, 3], added: [3], removed: [1] });
    expect(log.temporary).toHaveLength(1);
  });

  it('turns everything off when an empty set is sent', async () => {
    const e = await seedMember(h.pool, { username: 'empty', keys: [1] });
    expect((await h.call('PUT', `/api/members/${e}/permissions`, { permissions: [] }, admin)).status).toBe(200);
    expect((await h.pool.query(`SELECT is_enabled FROM member_permissions WHERE member_id=$1`, [e])).rows[0].is_enabled).toBe(false);
  });

  it('refuses invalid sets and unknown members', async () => {
    expect((await h.call('PUT', `/api/members/${id}/permissions`, { permissions: [{ permissionKey: 10, isEnabled: true }] }, admin)).status).toBe(400);
    expect((await h.call('PUT', `/api/members/${id}/permissions`, { nope: true }, admin)).status).toBe(400);
    expect((await h.call('PUT', '/api/members/11111111-1111-4111-8111-111111111111/permissions', { permissions: [] }, admin)).status).toBe(404);
  });

  it('stops honouring a temporary grant once it has expired', async () => {
    const t = await seedMember(h.pool, { username: 'tempkey', keys: [1] });
    await h.pool.query(`INSERT INTO member_permissions (member_id, permission_key, is_enabled, duration_mode, expires_at) VALUES ($1,6,true,'temporary', NOW() + INTERVAL '1 hour'), ($1,7,true,'temporary', NOW() - INTERVAL '1 hour')`, [t]);
    const cookie = await signIn(h, 'tempkey');
    expect((await h.call('GET', '/api/auth/me', undefined, cookie)).body.permissions).toEqual([1, 6]);
  });
});

describe('freezing, unfreezing and 2FA reset', () => {
  it('freezes without deleting, ends sessions and records the reason', async () => {
    const id = await seedMember(h.pool, { username: 'frz' });
    const cookie = await signIn(h, 'frz');
    expect((await h.call('POST', `/api/members/${id}/freeze`, { reason: 'x' }, admin)).status).toBe(400);
    const r = await h.call('POST', `/api/members/${id}/freeze`, { reason: 'انتهاء المهمة', handedOverTo: adminId }, admin);
    expect(r.status).toBe(200);
    expect((await h.call('GET', '/api/auth/me', undefined, cookie)).status).toBe(401);
    const row = (await h.pool.query(`SELECT status, frozen_reason, handed_over_to FROM members WHERE id=$1`, [id])).rows[0];
    expect(row).toEqual({ status: 'frozen', frozen_reason: 'انتهاء المهمة', handed_over_to: adminId });
    expect((await h.call('POST', `/api/members/${id}/freeze`, { reason: 'مرة ثانية' }, admin)).status).toBe(400);
    const un = await h.call('POST', `/api/members/${id}/unfreeze`, {}, admin);
    expect(un.status).toBe(200);
    expect((await h.pool.query(`SELECT status, frozen_reason FROM members WHERE id=$1`, [id])).rows[0]).toEqual({ status: 'active', frozen_reason: null });
    expect(await auditActions()).toEqual(expect.arrayContaining(['member.frozen', 'member.unfrozen']));
  });

  it('will not let the Secretariat freeze or reset their own account', async () => {
    expect((await h.call('POST', `/api/members/${adminId}/freeze`, { reason: 'تجربة تجميد' }, admin)).status).toBe(400);
    expect((await h.call('POST', `/api/members/${adminId}/reset-2fa`, {}, admin)).status).toBe(400);
  });

  it('404s for unknown members', async () => {
    const ghost = '11111111-1111-4111-8111-111111111111';
    for (const a of ['unfreeze', 'reset-2fa']) expect((await h.call('POST', `/api/members/${ghost}/${a}`, {}, admin)).status).toBe(404);
    expect((await h.call('POST', `/api/members/${ghost}/freeze`, { reason: 'سبب كافٍ' }, admin)).status).toBe(404);
  });

  it('resets 2FA so the member must enrol again, with the old recovery codes gone', async () => {
    const id = await seedMember(h.pool, { username: 'lostphone' });
    await signIn(h, 'lostphone');
    expect((await h.pool.query(`SELECT COUNT(*)::int n FROM recovery_codes WHERE member_id=$1`, [id])).rows[0].n).toBe(8);
    expect((await h.call('POST', `/api/members/${id}/reset-2fa`, {}, admin)).status).toBe(200);
    expect((await h.pool.query(`SELECT COUNT(*)::int n FROM recovery_codes WHERE member_id=$1`, [id])).rows[0].n).toBe(0);
    const l = await h.call('POST', '/api/auth/login', { username: 'lostphone', password: 'Password-12345' });
    expect(l.body.stage).toBe('enroll_2fa');
    expect(await auditActions()).toContain('member.2fa_reset');
  });
});

describe('periodic access reviews', () => {
  it('lists grants whose interval has elapsed and lets the Secretariat keep or revoke them', async () => {
    const id = await seedMember(h.pool, { username: 'rev', keys: [1, 2, 3] });
    await h.pool.query(`UPDATE member_permissions SET updated_at = NOW() - INTERVAL '45 days' WHERE member_id=$1 AND permission_key IN (1,2)`, [id]);
    await h.pool.query(`UPDATE member_permissions SET review_interval='6m', updated_at = NOW() - INTERVAL '45 days' WHERE member_id=$1 AND permission_key = 3`, [id]);
    const due = (await h.call('GET', '/api/permission-reviews/due', undefined, admin)).body.filter((d: any) => d.memberId === id);
    expect(due.map((d: any) => d.permissionKey).sort()).toEqual([1, 2]);
    expect(due[0]).toMatchObject({ memberName: expect.any(String), overdue: true });

    const [k, r] = due;
    expect((await h.call('POST', `/api/permission-reviews/${k.permissionId}`, { outcome: 'keep' }, admin)).status).toBe(200);
    expect((await h.call('POST', `/api/permission-reviews/${r.permissionId}`, { outcome: 'revoke' }, admin)).status).toBe(200);
    const after = (await h.call('GET', '/api/permission-reviews/due', undefined, admin)).body.filter((d: any) => d.memberId === id);
    expect(after).toHaveLength(0);
    expect((await h.pool.query(`SELECT is_enabled FROM member_permissions WHERE id=$1`, [r.permissionId])).rows[0].is_enabled).toBe(false);
    expect((await h.pool.query(`SELECT is_enabled FROM member_permissions WHERE id=$1`, [k.permissionId])).rows[0].is_enabled).toBe(true);
  });

  it('validates the outcome and the grant id', async () => {
    expect((await h.call('POST', '/api/permission-reviews/11111111-1111-4111-8111-111111111111', { outcome: 'keep' }, admin)).status).toBe(404);
    expect((await h.call('POST', '/api/permission-reviews/11111111-1111-4111-8111-111111111111', { outcome: 'maybe' }, admin)).status).toBe(400);
  });

  it('ignores grants that are already switched off', async () => {
    const id = await seedMember(h.pool, { username: 'off', keys: [1] });
    await h.pool.query(`UPDATE member_permissions SET is_enabled=false, updated_at = NOW() - INTERVAL '1 year' WHERE member_id=$1`, [id]);
    const due = (await h.call('GET', '/api/permission-reviews/due', undefined, admin)).body;
    expect(due.find((d: any) => d.memberId === id)).toBeUndefined();
  });
});
