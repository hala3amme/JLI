import 'reflect-metadata';
import { PERMISSION_KEYS } from '@jli/shared';
import { Pool } from 'pg';
import { hashPassword } from '../common/crypto';
import { config } from '../config';
import { migrate } from '../db/migrate';

/** One-time setup: creates the first Secretariat account. Usage: pnpm create-admin <username> "<full name>" <temp password> */
async function main() {
  const [username, fullName, password] = process.argv.slice(2);
  if (!username || !fullName || !password || password.length < 10) {
    console.error('Usage: pnpm create-admin <username> "<الاسم الكامل>" <temporary password, 10+ chars>');
    process.exit(1);
  }
  const pool = new Pool({ connectionString: config.databaseUrl });
  await migrate(pool);
  const existing = await pool.query(`SELECT 1 FROM committee_memberships WHERE committee_code = '03' AND role = 'secretary'`);
  if (existing.rowCount) {
    console.error('A Secretariat account already exists. Create further members from the app.');
    process.exit(1);
  }
  const m = await pool.query(
    `INSERT INTO members (username, full_name_ar, password_hash) VALUES ($1,$2,$3) RETURNING id`,
    [username.toLowerCase(), fullName, await hashPassword(password)],
  );
  const id = m.rows[0].id;
  await pool.query(`INSERT INTO committee_memberships (member_id, committee_code, role) VALUES ($1,'03','secretary')`, [id]);
  for (const k of PERMISSION_KEYS) {
    await pool.query(`INSERT INTO member_permissions (member_id, permission_key, is_enabled, granted_by) VALUES ($1,$2,true,$1)`, [id, k.key]);
  }
  await pool.query(
    `INSERT INTO audit_logs (actor_id, action_type, target_entity, details_json) VALUES ($1,'member.created_first_admin',$2,'{}')`,
    [id, `member:${id}`],
  );
  console.log(`Created Secretariat account "${username}". First login requires changing the password and enrolling 2FA.`);
  await pool.end();
}
main().catch((e) => { console.error(e); process.exit(1); });
