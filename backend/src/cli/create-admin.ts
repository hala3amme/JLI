import 'reflect-metadata';
import { PERMISSION_KEYS } from '@jli/shared';
import { Pool } from 'pg';
import { hashPassword } from '../common/crypto';
import { config } from '../config';
import { migrate } from '../db/migrate';

/** One-time setup: creates the first Secretariat account (all 15 keys). Fails if one already exists. */
export async function createAdmin(pool: Pool, username: string, fullName: string, password: string): Promise<string> {
  if (!username || !fullName || password.length < 10) {
    throw new Error('Usage: pnpm create-admin <username> "<الاسم الكامل>" <temporary password, 10+ chars>');
  }
  await migrate(pool);
  const existing = await pool.query(`SELECT 1 FROM committee_memberships WHERE committee_code = '03' AND role = 'secretary'`);
  if (existing.rowCount) throw new Error('A Secretariat account already exists. Create further members from the app.');
  const m = await pool.query(
    `INSERT INTO members (username, full_name_ar, password_hash) VALUES ($1,$2,$3) RETURNING id`,
    [username.toLowerCase(), fullName, await hashPassword(password)],
  );
  const id: string = m.rows[0].id;
  await pool.query(`INSERT INTO committee_memberships (member_id, committee_code, role) VALUES ($1,'03','secretary')`, [id]);
  for (const k of PERMISSION_KEYS) {
    await pool.query(`INSERT INTO member_permissions (member_id, permission_key, is_enabled, granted_by) VALUES ($1,$2,true,$1)`, [id, k.key]);
  }
  await pool.query(
    `INSERT INTO audit_logs (actor_id, action_type, target_entity, details_json) VALUES ($1,'member.created_first_admin',$2,'{}')`,
    [id, `member:${id}`],
  );
  return id;
}

if (require.main === module) {
  const [username, fullName, password] = process.argv.slice(2);
  const pool = new Pool({ connectionString: config.databaseUrl });
  createAdmin(pool, username, fullName, password ?? '')
    .then(() => console.log(`Created Secretariat account "${username}". First login requires changing the password and enrolling 2FA.`))
    .catch((e) => { console.error(e.message); process.exitCode = 1; })
    .finally(() => pool.end());
}
