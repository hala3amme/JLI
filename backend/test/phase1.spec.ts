import 'reflect-metadata';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { generate } from 'otplib';
import { Pool } from 'pg';
import { PERMISSION_KEYS } from '@jli/shared';

process.env.DATABASE_URL = 'postgres://jli:jli_dev_password@localhost:5440/jli_test';
process.env.APP_ENCRYPTION_KEY = 'a'.repeat(64);

import { createApp } from '../src/app';
import { hashPassword } from '../src/common/crypto';
import { migrate } from '../src/db/migrate';

let app: NestFastifyApplication;
let pool: Pool;

async function call(method: 'GET' | 'POST' | 'PUT', url: string, payload?: unknown, cookie?: string) {
  const res = await app.inject({ method, url, payload: payload as never, headers: cookie ? { cookie } : {} });
  const set = res.headers['set-cookie'];
  const c = Array.isArray(set) ? set[0] : set;
  return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null, cookie: c ? String(c).split(';')[0] : undefined };
}

async function fullLogin(username: string, password: string, secretOut?: { secret?: string }) {
  const l = await call('POST', '/api/auth/login', { username, password });
  expect(l.status).toBe(200);
  let cookie = l.cookie!;
  if (l.body.stage === 'enroll_2fa') {
    const s = await call('POST', '/api/auth/2fa/enroll/start', {}, cookie);
    expect(s.status).toBe(200);
    if (secretOut) secretOut.secret = s.body.manualKey;
    const code = await generate({ secret: s.body.manualKey });
    const c = await call('POST', '/api/auth/2fa/enroll/confirm', { code }, cookie);
    expect(c.status).toBe(200);
    expect(c.body.recoveryCodes).toHaveLength(8);
    cookie = c.cookie ?? cookie;
  } else if (secretOut?.secret) {
    const v = await call('POST', '/api/auth/2fa/verify', { code: await generate({ secret: secretOut.secret }) }, cookie);
    expect(v.status).toBe(200);
    cookie = v.cookie ?? cookie;
  }
  return cookie;
}

beforeAll(async () => {
  pool = new Pool({ connectionString: process.env.DATABASE_URL });
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(pool);
  const m = await pool.query(`INSERT INTO members (username, full_name_ar, password_hash) VALUES ('admin','أمين السر التجريبي',$1) RETURNING id`, [await hashPassword('Temp-pass-12345')]);
  const id = m.rows[0].id;
  await pool.query(`INSERT INTO committee_memberships (member_id, committee_code, role) VALUES ($1,'03','secretary')`, [id]);
  for (const k of PERMISSION_KEYS) await pool.query(`INSERT INTO member_permissions (member_id, permission_key, is_enabled) VALUES ($1,$2,true)`, [id, k.key]);
  app = await createApp();
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
});

afterAll(async () => {
  await app.close();
  await pool.end();
});

describe('phase 1', () => {
  const adminSecret: { secret?: string } = {};
  let adminCookie: string;
  let memberId: string;

  it('requires 2FA enrolment and a password change before anything else works', async () => {
    const l = await call('POST', '/api/auth/login', { username: 'admin', password: 'Temp-pass-12345' });
    expect(l.body.stage).toBe('enroll_2fa');
    // before 2FA the session cannot reach the app
    expect((await call('GET', '/api/members', undefined, l.cookie)).status).toBe(403);
    adminCookie = await fullLogin('admin', 'Temp-pass-12345', adminSecret);
    // active, but the temporary password must be changed first
    expect((await call('GET', '/api/members', undefined, adminCookie)).status).toBe(403);
    expect((await call('POST', '/api/auth/password', { newPassword: 'Brand-new-pass-1' }, adminCookie)).status).toBe(200);
    expect((await call('GET', '/api/members', undefined, adminCookie)).status).toBe(200);
  });

  it('rejects bad passwords and locks the account after repeated failures', async () => {
    expect((await call('POST', '/api/auth/login', { username: 'nobody', password: 'x' })).status).toBe(401);
    for (let i = 0; i < 5; i++) await call('POST', '/api/auth/login', { username: 'admin', password: 'wrong' });
    expect((await call('POST', '/api/auth/login', { username: 'admin', password: 'Brand-new-pass-1' })).status).toBe(403);
    await pool.query(`UPDATE members SET locked_until = NULL WHERE username = 'admin'`);
  });

  it('requires a valid authenticator code on later logins', async () => {
    const l = await call('POST', '/api/auth/login', { username: 'admin', password: 'Brand-new-pass-1' });
    expect(l.body.stage).toBe('password_ok');
    expect((await call('POST', '/api/auth/2fa/verify', { code: '000000' }, l.cookie)).status).toBe(401);
    expect((await call('GET', '/api/members', undefined, l.cookie)).status).toBe(403);
    adminCookie = await fullLogin('admin', 'Brand-new-pass-1', adminSecret);
  });

  it('lets the Secretariat create a member and grant permissions; secretariat-only keys are refused for others', async () => {
    const created = await call('POST', '/api/members', {
      username: 'sara', fullNameAr: 'سارة أحمد', initialPassword: 'Sara-temp-12345',
      memberships: [{ committeeCode: '02', role: 'liaison' }],
      permissions: [{ permissionKey: 1, isEnabled: true }, { permissionKey: 5, isEnabled: true, durationMode: 'temporary', expiresAt: new Date(Date.now() + 86_400_000).toISOString() }],
    }, adminCookie);
    expect(created.status).toBe(201);
    memberId = created.body.id;
    const bad = await call('PUT', `/api/members/${memberId}/permissions`, { permissions: [{ permissionKey: 4, isEnabled: true }] }, adminCookie);
    expect(bad.status).toBe(400);
    const dup = await call('POST', '/api/members', { username: 'sara', fullNameAr: 'سارة أحمد', initialPassword: 'Sara-temp-12345', memberships: [{ committeeCode: '02', role: 'member' }] }, adminCookie);
    expect(dup.status).toBe(409);
  });

  it('keeps ordinary members out of Secretariat endpoints', async () => {
    const sara: { secret?: string } = {};
    let cookie = await fullLogin('sara', 'Sara-temp-12345', sara);
    await call('POST', '/api/auth/password', { newPassword: 'Sara-new-pass-12' }, cookie);
    expect((await call('GET', '/api/members', undefined, cookie)).status).toBe(403);
    expect((await call('GET', '/api/audit', undefined, cookie)).status).toBe(403);
    const me = await call('GET', '/api/auth/me', undefined, cookie);
    expect(me.body.permissions).toEqual([1, 5]);
    cookie = '';
  });

  it('View As is read-only, previews the target and is logged', async () => {
    const start = await call('POST', '/api/view-as/start', { mode: 'user', targetMemberId: memberId, reason: 'اختبار' }, adminCookie);
    expect(start.status).toBe(200);
    const me = await call('GET', '/api/auth/me', undefined, adminCookie);
    expect(me.body.viewAs).not.toBeNull();
    expect(me.body.permissions).toEqual([1, 5]);
    expect(me.body.isSecretariat).toBe(false);
    // writes are rejected on the server
    expect((await call('POST', '/api/members', { username: 'x1', fullNameAr: 'اسم طويل', initialPassword: 'Long-pass-12345', memberships: [{ committeeCode: '02', role: 'member' }] }, adminCookie)).status).toBe(403);
    // another view-as cannot start while one is active
    expect((await call('POST', '/api/view-as/start', { mode: 'role', targetRole: 'member' }, adminCookie)).status).toBe(403);
    expect((await call('POST', '/api/view-as/stop', {}, adminCookie)).status).toBe(200);
    const after = await call('GET', '/api/auth/me', undefined, adminCookie);
    expect(after.body.viewAs).toBeNull();
    expect(after.body.isSecretariat).toBe(true);
    const log = await pool.query(`SELECT action_type FROM audit_logs WHERE action_type LIKE 'view_as.%' ORDER BY seq`);
    expect(log.rows.map((r) => r.action_type)).toEqual(['view_as.started', 'view_as.ended']);
  });

  it('freezes a member (never deletes) and ends their sessions', async () => {
    const f = await call('POST', `/api/members/${memberId}/freeze`, { reason: 'انتهاء المهمة' }, adminCookie);
    expect(f.status).toBe(200);
    expect((await call('POST', '/api/auth/login', { username: 'sara', password: 'Sara-new-pass-12' })).status).toBe(401);
    const row = await pool.query(`SELECT status FROM members WHERE username = 'sara'`);
    expect(row.rows[0].status).toBe('frozen');
  });

  it('keeps the audit log append-only and tamper-evident', async () => {
    await expect(pool.query(`UPDATE audit_logs SET action_type = 'x'`)).rejects.toThrow(/append-only/);
    await expect(pool.query(`DELETE FROM audit_logs`)).rejects.toThrow(/append-only/);
    await expect(pool.query(`TRUNCATE audit_logs`)).rejects.toThrow(/append-only/);
    const v = await call('GET', '/api/audit/verify', undefined, adminCookie);
    expect(v.body.ok).toBe(true);
    expect(v.body.total).toBeGreaterThan(10);
    // a tampering attempt that bypasses the triggers must be detected by the chain
    await pool.query('ALTER TABLE audit_logs DISABLE TRIGGER audit_logs_no_update');
    await pool.query(`UPDATE audit_logs SET action_type = 'tampered' WHERE seq = (SELECT MIN(seq) + 3 FROM audit_logs)`);
    await pool.query('ALTER TABLE audit_logs ENABLE TRIGGER audit_logs_no_update');
    const v2 = await call('GET', '/api/audit/verify', undefined, adminCookie);
    expect(v2.body.ok).toBe(false);
  });
});
