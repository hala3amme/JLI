import { ensureSuperAdmin } from '../src/cli/create-admin';
import { Harness, boot, signIn } from './helpers';

let h: Harness;
beforeAll(async () => { h = await boot(); });
afterAll(() => h.close());

describe('seeded super admin', () => {
  it('is created on a fresh database with a generated strong password shown once', async () => {
    const r = await ensureSuperAdmin(h.pool, {});
    expect(r).toMatchObject({ created: true, username: 'superadmin' });
    expect(r.generatedPassword!.length).toBeGreaterThanOrEqual(16);
    const row = (await h.pool.query(`SELECT must_change_password, status FROM members WHERE username='superadmin'`)).rows[0];
    expect(row).toEqual({ must_change_password: true, status: 'active' });
    expect((await h.pool.query(`SELECT COUNT(*)::int n FROM member_permissions WHERE is_enabled`)).rows[0].n).toBe(15);
  });

  it('can sign in, must set 2FA and a new password, and then manages members', async () => {
    const pw = 'Seed-initial-pass-1'; // the generated one is random, so the test sets a known one
    const { hashPassword } = await import('../src/common/crypto');
    await h.pool.query(`UPDATE members SET password_hash = $1 WHERE username='superadmin'`, [await hashPassword(pw)]);
    const cookie = await signIn(h, 'superadmin', pw);
    expect((await h.call('GET', '/api/members', undefined, cookie)).status).toBe(403); // temporary password not yet changed
    await h.call('POST', '/api/auth/password', { newPassword: 'My-own-new-pass-1' }, cookie);
    const made = await h.call('POST', '/api/members', { username: 'first.member', fullNameAr: 'أول عضو', initialPassword: 'Initial-pass-12', memberships: [{ committeeCode: '01', role: 'member' }] }, cookie);
    expect(made.status).toBe(201);
  });

  it('does nothing when a Secretariat already exists', async () => {
    expect(await ensureSuperAdmin(h.pool, {})).toEqual({ created: false });
    expect((await h.pool.query(`SELECT COUNT(*)::int n FROM members WHERE username = 'superadmin'`)).rows[0].n).toBe(1);
  });
});

describe('seeded super admin from environment settings', () => {
  it('uses the given username, name and password, and reports no generated password', async () => {
    await h.pool.query(`DELETE FROM committee_memberships WHERE role = 'secretary'`);
    const r = await ensureSuperAdmin(h.pool, { SEED_ADMIN_USERNAME: 'Owner', SEED_ADMIN_NAME: 'صاحب النظام', SEED_ADMIN_PASSWORD: 'Chosen-by-owner-1' });
    expect(r).toEqual({ created: true, username: 'owner', generatedPassword: undefined });
    expect((await h.pool.query(`SELECT full_name_ar FROM members WHERE username='owner'`)).rows[0].full_name_ar).toBe('صاحب النظام');
  });

  it('refuses a password that is too short instead of creating a weak account', async () => {
    await h.pool.query(`DELETE FROM committee_memberships WHERE role = 'secretary'`);
    await expect(ensureSuperAdmin(h.pool, { SEED_ADMIN_USERNAME: 'weak', SEED_ADMIN_PASSWORD: 'short' })).rejects.toThrow(/Usage/);
  });
});
