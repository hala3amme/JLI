import { COMMITTEES, PERMISSION_KEYS } from '@jli/shared';
import { Pool } from 'pg';

/** Idempotent reference data: committees, the 15 permission keys, and the system actor. */
export async function seedReference(pool: Pool) {
  for (const c of COMMITTEES) {
    await pool.query(
      `INSERT INTO committees (code, name_ar, status) VALUES ($1,$2,$3)
       ON CONFLICT (code) DO UPDATE SET name_ar = EXCLUDED.name_ar`,
      [c.code, c.nameAr, c.suspended ? 'suspended' : 'active'],
    );
  }
  for (const k of PERMISSION_KEYS) {
    await pool.query(
      `INSERT INTO permission_keys (key, code, name_ar, conditional) VALUES ($1,$2,$3,$4)
       ON CONFLICT (key) DO UPDATE SET code = EXCLUDED.code, name_ar = EXCLUDED.name_ar, conditional = EXCLUDED.conditional`,
      [k.key, k.code, k.nameAr, k.conditional],
    );
  }
  // Actor for events with no known member (e.g. a login attempt for an unknown username). Cannot log in.
  await pool.query(
    `INSERT INTO members (username, full_name_ar, password_hash, must_change_password, status, frozen_at, frozen_reason)
     VALUES ('system', 'النظام', '!', false, 'frozen', NOW(), 'حساب نظام داخلي')
     ON CONFLICT (username) DO NOTHING`,
  );
}
