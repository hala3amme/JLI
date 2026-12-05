import { Pool } from 'pg';
import { COMMITTEES, PERMISSION_KEYS } from '@jli/shared';
import { Harness, boot } from './helpers';
import { createAdmin } from '../src/cli/create-admin';
import { migrate } from '../src/db/migrate';
import { seedReference } from '../src/db/seed-reference';
import { signIn } from './helpers';

let h: Harness;
beforeAll(async () => { h = await boot(); });
afterAll(() => h.close());

describe('migrations and reference data', () => {
  it('is idempotent: running again changes nothing', async () => {
    const before = (await h.pool.query('SELECT COUNT(*)::int n FROM _migrations')).rows[0].n;
    await migrate(h.pool);
    await migrate(h.pool);
    expect((await h.pool.query('SELECT COUNT(*)::int n FROM _migrations')).rows[0].n).toBe(before);
    expect((await h.pool.query('SELECT COUNT(*)::int n FROM committees')).rows[0].n).toBe(7);
  });

  it('seeds the seven committees, with Treasury suspended', async () => {
    const rows = (await h.pool.query('SELECT code, status FROM committees ORDER BY code')).rows;
    expect(rows.map((r) => r.code)).toEqual(COMMITTEES.map((c) => c.code));
    expect(rows.find((r) => r.code === '06').status).toBe('suspended');
    expect(rows.filter((r) => r.status === 'active')).toHaveLength(6);
  });

  it('seeds all 15 permission keys with Arabic names', async () => {
    const rows = (await h.pool.query('SELECT key, name_ar FROM permission_keys ORDER BY key')).rows;
    expect(rows.map((r) => r.key)).toEqual(PERMISSION_KEYS.map((k) => k.key));
    rows.forEach((r) => expect(r.name_ar).toMatch(/[؀-ۿ]/));
  });

  it('reseeding updates names without duplicating rows or the system account', async () => {
    await h.pool.query(`UPDATE committees SET name_ar = 'x' WHERE code = '01'`);
    await seedReference(h.pool);
    await seedReference(h.pool);
    expect((await h.pool.query(`SELECT name_ar FROM committees WHERE code='01'`)).rows[0].name_ar).toBe('لجنة الاستقطاب');
    expect((await h.pool.query(`SELECT COUNT(*)::int n FROM members WHERE username='system'`)).rows[0].n).toBe(1);
  });

  it('rolls a failing migration back and reports it', async () => {
    const dir = await import('path').then((p) => p.join(__dirname, '../src/db/migrations'));
    const fs = await import('fs');
    const bad = `${dir}/9999_bad.sql`;
    fs.writeFileSync(bad, 'CREATE TABLE should_vanish (id int); SELECT 1/0;');
    try {
      await expect(migrate(h.pool)).rejects.toThrow(/division by zero/);
      expect((await h.pool.query(`SELECT to_regclass('should_vanish') AS t`)).rows[0].t).toBeNull();
      expect((await h.pool.query(`SELECT 1 FROM _migrations WHERE name='9999_bad.sql'`)).rowCount).toBe(0);
    } finally {
      fs.unlinkSync(bad);
    }
  });
});

describe('schema guarantees', () => {
  it('limits permission keys to 1..15 and one row per member and key', async () => {
    const m = (await h.pool.query(`SELECT id FROM members WHERE username='system'`)).rows[0].id;
    await expect(h.pool.query(`INSERT INTO member_permissions (member_id, permission_key) VALUES ($1, 16)`, [m])).rejects.toThrow();
    await h.pool.query(`INSERT INTO member_permissions (member_id, permission_key) VALUES ($1, 1)`, [m]);
    await expect(h.pool.query(`INSERT INTO member_permissions (member_id, permission_key) VALUES ($1, 1)`, [m])).rejects.toThrow(/duplicate key/);
  });

  it('enforces the spec table checks on minutes', async () => {
    await expect(h.pool.query(`INSERT INTO meeting_minutes_pipeline (meeting_ref, entity_code, wizard_step) VALUES ('M1','01',5)`)).rejects.toThrow();
    await expect(h.pool.query(`INSERT INTO meeting_minutes_pipeline (meeting_ref, entity_code) VALUES ('M2','99')`)).rejects.toThrow();
    await h.pool.query(`INSERT INTO meeting_minutes_pipeline (meeting_ref, entity_code) VALUES ('M3','01')`);
    const r = (await h.pool.query(`SELECT wizard_step, version_number, approval_status, fidelity_check_status, transcript_locked FROM meeting_minutes_pipeline WHERE meeting_ref='M3'`)).rows[0];
    expect(r).toEqual({ wizard_step: 1, version_number: 'v1.0', approval_status: 'draft', fidelity_check_status: 'pending', transcript_locked: false });
  });

  it('never deletes minutes and checks source file categories', async () => {
    const p = (await h.pool.query(`SELECT id FROM meeting_minutes_pipeline WHERE meeting_ref='M3'`)).rows[0].id;
    await expect(h.pool.query(`INSERT INTO minute_source_files (pipeline_id, pane_type, original_filename, file_category, storage_bucket_path) VALUES ($1,'audio_pane','a.mp4','video','x')`, [p])).rejects.toThrow();
    await h.pool.query(`INSERT INTO minute_source_files (pipeline_id, pane_type, original_filename, file_category, storage_bucket_path) VALUES ($1,'audio_pane','a.m4a','audio_normalized','x')`, [p]);
    await expect(h.pool.query(`DELETE FROM meeting_minutes_pipeline WHERE id=$1`, [p])).rejects.toThrow(/never deleted/);
    expect((await h.pool.query(`SELECT COUNT(*)::int n FROM minute_source_files`)).rows[0].n).toBe(1);
  });
});

describe('first Secretariat account', () => {
  it('validates its arguments', async () => {
    await expect(createAdmin(h.pool, '', 'اسم', 'long-enough-pass')).rejects.toThrow(/Usage/);
    await expect(createAdmin(h.pool, 'boss', '', 'long-enough-pass')).rejects.toThrow(/Usage/);
    await expect(createAdmin(h.pool, 'boss', 'اسم', 'short')).rejects.toThrow(/Usage/);
  });

  it('creates a Secretariat member with all 15 keys, who must change the temporary password, and only once', async () => {
    const id = await createAdmin(h.pool, 'Boss', 'أمين السر الأول', 'Temp-pass-12345');
    const keys = (await h.pool.query(`SELECT COUNT(*)::int n FROM member_permissions WHERE member_id=$1 AND is_enabled`, [id])).rows[0].n;
    expect(keys).toBe(15);
    expect((await h.pool.query(`SELECT username, must_change_password FROM members WHERE id=$1`, [id])).rows[0]).toEqual({ username: 'boss', must_change_password: true });
    expect((await h.pool.query(`SELECT action_type FROM audit_logs WHERE actor_id=$1`, [id])).rows[0].action_type).toBe('member.created_first_admin');
    await expect(createAdmin(h.pool, 'second', 'آخر', 'Temp-pass-12345')).rejects.toThrow(/already exists/);
    const cookie = await signIn(h, 'boss', 'Temp-pass-12345');
    expect((await h.call('GET', '/api/auth/me', undefined, cookie)).body.isSecretariat).toBe(true);
  });
});

describe('app wiring', () => {
  it('serves the reference catalogue to signed-in members only', async () => {
    expect((await h.call('GET', '/api/reference')).status).toBe(401);
    const cookie = await signIn(h, 'boss', 'Temp-pass-12345');
    await h.call('POST', '/api/auth/password', { newPassword: 'Boss-new-pass-123' }, cookie);
    const r = await h.call('GET', '/api/reference', undefined, cookie);
    expect(r.status).toBe(200);
    expect(r.body.committees).toHaveLength(7);
    expect(r.body.permissionKeys).toHaveLength(15);
  });

  it('returns 404 for unknown routes', async () => {
    expect((await h.call('GET', '/api/nothing-here')).status).toBe(404);
  });

  it('opens its own pool from the configured URL', async () => {
    const { createPool } = await import('../src/db/db');
    const pool: Pool = createPool();
    expect((await pool.query('SELECT 1 AS ok')).rows[0].ok).toBe(1);
    await pool.end();
  });
});
