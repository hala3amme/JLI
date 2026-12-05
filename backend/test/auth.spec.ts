import { generate } from 'otplib';
import { Harness, boot, secrets, seedMember, signIn } from './helpers';

let h: Harness;
beforeAll(async () => { h = await boot(); });
afterAll(() => h.close());

const login = (username: string, password = 'Password-12345') => h.call('POST', '/api/auth/login', { username, password });
const actions = async (u: string) =>
  (await h.pool.query(`SELECT a.action_type FROM audit_logs a JOIN members m ON m.id = a.actor_id WHERE m.username = $1 ORDER BY a.seq`, [u])).rows.map((r) => r.action_type);

describe('login', () => {
  it('rejects bad input with an Arabic validation message', async () => {
    const r = await h.call('POST', '/api/auth/login', { username: 'ab', password: '' });
    expect(r.status).toBe(400);
    expect(r.body.message).toMatch(/اسم المستخدم/);
  });

  it('answers unknown users and wrong passwords identically, and logs both', async () => {
    await seedMember(h.pool, { username: 'known' });
    const unknown = await login('ghost');
    const wrong = await login('known', 'not-the-password');
    expect(unknown.status).toBe(401);
    expect(wrong.status).toBe(401);
    expect(unknown.body.message).toBe(wrong.body.message);
    expect(await actions('system')).toContain('auth.login_failed');
    expect(await actions('known')).toContain('auth.login_failed');
  });

  it('never lets the internal system account log in', async () => {
    expect((await login('system', '!')).status).toBe(401);
  });

  it('locks an account for 15 minutes after five failures, even for the right password', async () => {
    await seedMember(h.pool, { username: 'locky' });
    for (let i = 0; i < 5; i++) expect((await login('locky', 'bad')).status).toBe(401);
    const locked = await login('locky');
    expect(locked.status).toBe(403);
    const row = (await h.pool.query(`SELECT locked_until FROM members WHERE username='locky'`)).rows[0];
    expect(new Date(row.locked_until).getTime()).toBeGreaterThan(Date.now() + 10 * 60_000);
    await h.pool.query(`UPDATE members SET locked_until = NOW() - INTERVAL '1 minute' WHERE username='locky'`);
    expect((await login('locky')).status).toBe(200);
  });

  it('resets the failure counter after a good login', async () => {
    await seedMember(h.pool, { username: 'counter' });
    await login('counter', 'bad');
    await login('counter');
    expect((await h.pool.query(`SELECT failed_logins FROM members WHERE username='counter'`)).rows[0].failed_logins).toBe(0);
  });

  it('refuses frozen accounts', async () => {
    await seedMember(h.pool, { username: 'frosty' });
    await h.pool.query(`UPDATE members SET status='frozen' WHERE username='frosty'`);
    const r = await login('frosty');
    expect(r.status).toBe(401);
    expect(r.body.message).toMatch(/مجمّد/);
  });

  it('sets an httpOnly, same-site cookie', async () => {
    await seedMember(h.pool, { username: 'cookie' });
    const res = await h.app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'cookie', password: 'Password-12345' } });
    const set = String(res.headers['set-cookie']);
    expect(set).toMatch(/HttpOnly/i);
    expect(set).toMatch(/SameSite=Strict/i);
  });
});

describe('two-factor enrolment and verification', () => {
  it('keeps a half-signed-in session out of the app until 2FA is done', async () => {
    await seedMember(h.pool, { username: 'half' });
    const l = await login('half');
    expect(l.body.stage).toBe('enroll_2fa');
    expect((await h.call('GET', '/api/reference', undefined, l.cookie)).status).toBe(403);
    expect((await h.call('GET', '/api/auth/me', undefined, l.cookie)).body.stage).toBe('enroll_2fa');
  });

  it('needs start before confirm, and rejects a wrong code', async () => {
    await seedMember(h.pool, { username: 'enrol' });
    const l = await login('enrol');
    expect((await h.call('POST', '/api/auth/2fa/enroll/confirm', { code: '123456' }, l.cookie)).status).toBe(400);
    const s = await h.call('POST', '/api/auth/2fa/enroll/start', {}, l.cookie);
    expect(s.body.qrDataUrl).toMatch(/^data:image\/png;base64/);
    expect(s.body.otpauthUri).toMatch(/^otpauth:\/\/totp\//);
    const bad = await h.call('POST', '/api/auth/2fa/enroll/confirm', { code: '000000' }, l.cookie);
    expect(bad.status).toBe(400);
    expect((await h.call('POST', '/api/auth/2fa/enroll/confirm', { code: 'abc' }, l.cookie)).status).toBe(400);
  });

  it('completes enrolment, issues eight recovery codes and a full session', async () => {
    await seedMember(h.pool, { username: 'full' });
    const l = await login('full');
    const s = await h.call('POST', '/api/auth/2fa/enroll/start', {}, l.cookie);
    const c = await h.call('POST', '/api/auth/2fa/enroll/confirm', { code: await generate({ secret: s.body.manualKey }) }, l.cookie);
    expect(c.status).toBe(200);
    expect(c.body.recoveryCodes).toHaveLength(8);
    const stored = (await h.pool.query(`SELECT totp_secret_enc FROM members WHERE username='full'`)).rows[0].totp_secret_enc;
    expect(stored).not.toContain(s.body.manualKey);
    expect((await h.call('GET', '/api/auth/me', undefined, c.cookie)).body.stage).toBe('active');
    expect(await actions('full')).toContain('auth.2fa_enrolled');
  });

  it('cannot enrol twice', async () => {
    await seedMember(h.pool, { username: 'twice' });
    const cookie = await signIn(h, 'twice');
    expect((await h.call('POST', '/api/auth/2fa/enroll/start', {}, cookie)).status).toBe(403);
    const again = await login('twice');
    expect(again.body.stage).toBe('password_ok');
  });

  it('requires the right code on later logins and logs the failure', async () => {
    await seedMember(h.pool, { username: 'later' });
    await signIn(h, 'later');
    const l = await login('later');
    expect(l.body.stage).toBe('password_ok');
    expect((await h.call('POST', '/api/auth/2fa/verify', { code: '000000' }, l.cookie)).status).toBe(401);
    expect((await h.call('GET', '/api/reference', undefined, l.cookie)).status).toBe(403);
    const ok = await h.call('POST', '/api/auth/2fa/verify', { code: await generate({ secret: secrets.get('later')! }) }, l.cookie);
    expect(ok.status).toBe(200);
    expect((await h.call('GET', '/api/reference', undefined, ok.cookie)).status).toBe(200);
    expect(await actions('later')).toEqual(expect.arrayContaining(['auth.2fa_failed', 'auth.login_complete']));
  });

  it('rejects verify for a member who has no secret', async () => {
    await seedMember(h.pool, { username: 'nosecret' });
    const l = await login('nosecret');
    await h.pool.query(`UPDATE sessions SET stage='password_ok'`);
    expect((await h.call('POST', '/api/auth/2fa/verify', { code: '123456' }, l.cookie)).status).toBe(401);
  });
});

describe('recovery codes', () => {
  it('lets a member in once per code, then refuses reuse', async () => {
    await seedMember(h.pool, { username: 'lost' });
    const l0 = await login('lost');
    const s = await h.call('POST', '/api/auth/2fa/enroll/start', {}, l0.cookie);
    const c = await h.call('POST', '/api/auth/2fa/enroll/confirm', { code: await generate({ secret: s.body.manualKey }) }, l0.cookie);
    const [first, second] = c.body.recoveryCodes as string[];

    const l1 = await login('lost');
    expect((await h.call('POST', '/api/auth/2fa/recover', { recoveryCode: 'zzzzz-zzzzz' }, l1.cookie)).status).toBe(401);
    const ok = await h.call('POST', '/api/auth/2fa/recover', { recoveryCode: first.toUpperCase() }, l1.cookie);
    expect(ok.status).toBe(200);
    expect((await h.call('GET', '/api/reference', undefined, ok.cookie)).status).toBe(200);

    const l2 = await login('lost');
    expect((await h.call('POST', '/api/auth/2fa/recover', { recoveryCode: first }, l2.cookie)).status).toBe(401);
    expect((await h.call('POST', '/api/auth/2fa/recover', { recoveryCode: second }, l2.cookie)).status).toBe(200);
    expect(await actions('lost')).toEqual(expect.arrayContaining(['auth.recovery_failed', 'auth.recovery_code_used']));
  });

  it('validates the code format', async () => {
    await seedMember(h.pool, { username: 'fmt' });
    await signIn(h, 'fmt');
    const l = await login('fmt');
    expect((await h.call('POST', '/api/auth/2fa/recover', { recoveryCode: 'x' }, l.cookie)).status).toBe(400);
  });
});

describe('password change, logout and sessions', () => {
  it('blocks a member on a temporary password until they change it', async () => {
    await seedMember(h.pool, { username: 'temp', mustChangePassword: true });
    const cookie = await signIn(h, 'temp');
    const blocked = await h.call('GET', '/api/reference', undefined, cookie);
    expect(blocked.status).toBe(403);
    expect(blocked.body.message).toMatch(/كلمة المرور/);
    expect((await h.call('POST', '/api/auth/password', { newPassword: 'short' }, cookie)).status).toBe(400);
    expect((await h.call('POST', '/api/auth/password', { newPassword: 'Another-pass-123' }, cookie)).status).toBe(200);
    expect((await h.call('GET', '/api/reference', undefined, cookie)).status).toBe(200);
    expect((await login('temp', 'Password-12345')).status).toBe(401);
    expect((await login('temp', 'Another-pass-123')).status).toBe(200);
    expect(await actions('temp')).toContain('auth.password_changed');
  });

  it('logout ends the session for good', async () => {
    await seedMember(h.pool, { username: 'bye' });
    const cookie = await signIn(h, 'bye');
    const out = await h.call('POST', '/api/auth/logout', {}, cookie);
    expect(out.status).toBe(200);
    expect((await h.call('GET', '/api/auth/me', undefined, cookie)).status).toBe(401);
    expect(await actions('bye')).toContain('auth.logout');
  });

  it('refuses missing, unknown, expired and revoked sessions', async () => {
    await seedMember(h.pool, { username: 'sess' });
    const cookie = await signIn(h, 'sess');
    expect((await h.call('GET', '/api/auth/me')).status).toBe(401);
    expect((await h.call('GET', '/api/auth/me', undefined, 'jli_sid=forged')).status).toBe(401);
    await h.pool.query(`UPDATE sessions SET expires_at = NOW() - INTERVAL '1 second' WHERE member_id = (SELECT id FROM members WHERE username='sess')`);
    expect((await h.call('GET', '/api/auth/me', undefined, cookie)).status).toBe(401);
    const fresh = await signIn(h, 'sess');
    await h.pool.query(`UPDATE sessions SET revoked_at = NOW() WHERE member_id = (SELECT id FROM members WHERE username='sess')`);
    expect((await h.call('GET', '/api/auth/me', undefined, fresh)).status).toBe(401);
  });

  it('cuts off a session as soon as the member is frozen', async () => {
    await seedMember(h.pool, { username: 'cut' });
    const cookie = await signIn(h, 'cut');
    await h.pool.query(`UPDATE members SET status='frozen' WHERE username='cut'`);
    const r = await h.call('GET', '/api/auth/me', undefined, cookie);
    expect(r.status).toBe(401);
  });

  it('reports who the member is and what they may do', async () => {
    await seedMember(h.pool, { username: 'who', memberships: [['02', 'liaison'], ['04', 'member']], keys: [1, 9] });
    const cookie = await signIn(h, 'who');
    const me = (await h.call('GET', '/api/auth/me', undefined, cookie)).body;
    expect(me).toMatchObject({ username: 'who', stage: 'active', isSecretariat: false, permissions: [1, 9], viewAs: null });
    expect(me.memberships).toHaveLength(2);
  });
});
