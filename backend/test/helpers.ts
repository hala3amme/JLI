import 'reflect-metadata';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { generate } from 'otplib';
import { Pool } from 'pg';
import { PERMISSION_KEYS } from '@jli/shared';
import { createApp } from '../src/app';
import { hashPassword } from '../src/common/crypto';
import { migrate } from '../src/db/migrate';

export const secrets = new Map<string, string>();

export interface Harness {
  app: NestFastifyApplication;
  pool: Pool;
  call: (method: 'GET' | 'POST' | 'PUT', url: string, payload?: unknown, cookie?: string) => Promise<{ status: number; body: any; cookie?: string }>;
  close: () => Promise<void>;
}

/** Fresh schema + running app for one spec file. Files run one after another against jli_test. */
export async function boot(): Promise<Harness> {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(pool);
  secrets.clear();
  const app = await createApp();
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  const call: Harness['call'] = async (method, url, payload, cookie) => {
    const res = await app.inject({ method, url, payload: payload as never, headers: cookie ? { cookie } : {} });
    const set = res.headers['set-cookie'];
    const c = Array.isArray(set) ? set[0] : set;
    return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null, cookie: c ? String(c).split(';')[0] : undefined };
  };
  return { app, pool, call, close: async () => { await app.close(); await pool.end(); } };
}

export interface NewMember {
  username: string;
  password?: string;
  fullName?: string;
  memberships?: [string, string][];
  keys?: number[] | 'all';
  mustChangePassword?: boolean;
}

/** Inserts a member directly (bypassing the API) so each test controls its own starting state. */
export async function seedMember(pool: Pool, m: NewMember): Promise<string> {
  const r = await pool.query(
    `INSERT INTO members (username, full_name_ar, password_hash, must_change_password) VALUES ($1,$2,$3,$4) RETURNING id`,
    [m.username, m.fullName ?? `عضو ${m.username}`, await hashPassword(m.password ?? 'Password-12345'), m.mustChangePassword ?? false],
  );
  const id: string = r.rows[0].id;
  for (const [code, role] of m.memberships ?? [['01', 'member']]) {
    await pool.query(`INSERT INTO committee_memberships (member_id, committee_code, role) VALUES ($1,$2,$3)`, [id, code, role]);
  }
  const keys = m.keys === 'all' ? PERMISSION_KEYS.map((k) => k.key) : m.keys ?? [];
  for (const k of keys) {
    await pool.query(`INSERT INTO member_permissions (member_id, permission_key, is_enabled) VALUES ($1,$2,true)`, [id, k]);
  }
  return id;
}

export const seedSecretariat = (pool: Pool, username = 'admin', password = 'Password-12345') =>
  seedMember(pool, { username, password, memberships: [['03', 'secretary']], keys: 'all' });

/** Full sign-in: password, then enrolment on first use or a TOTP code afterwards. Returns the session cookie. */
export async function signIn(h: Harness, username: string, password = 'Password-12345'): Promise<string> {
  const l = await h.call('POST', '/api/auth/login', { username, password });
  if (l.status !== 200) throw new Error(`login failed: ${l.status} ${JSON.stringify(l.body)}`);
  let cookie = l.cookie!;
  if (l.body.stage === 'enroll_2fa') {
    const s = await h.call('POST', '/api/auth/2fa/enroll/start', {}, cookie);
    secrets.set(username, s.body.manualKey);
    const c = await h.call('POST', '/api/auth/2fa/enroll/confirm', { code: await generate({ secret: s.body.manualKey }) }, cookie);
    if (c.status !== 200) throw new Error(`enroll failed: ${JSON.stringify(c.body)}`);
    return c.cookie ?? cookie;
  }
  const v = await h.call('POST', '/api/auth/2fa/verify', { code: await generate({ secret: secrets.get(username)! }) }, cookie);
  if (v.status !== 200) throw new Error(`verify failed: ${JSON.stringify(v.body)}`);
  return v.cookie ?? cookie;
}

export const validMember = (over: Record<string, unknown> = {}) => ({
  username: 'newbie', fullNameAr: 'عضو جديد تجريبي', initialPassword: 'Initial-pass-12',
  memberships: [{ committeeCode: '02', role: 'member' }], permissions: [], ...over,
});

/** Raw-bytes upload, as the browser sends audio, PDF and Word files. */
export async function upload(h: Harness, url: string, body: Buffer | string, cookie: string, type = 'application/octet-stream') {
  const res = await h.app.inject({ method: 'POST', url, payload: body as never, headers: { cookie, 'content-type': type } });
  return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
}

/** A real .docx with a paragraph and a two-row table, built in memory. */
export async function makeDocx(paragraph: string, rows: string[][]): Promise<Buffer> {
  const JSZip = (await import('jszip')).default;
  const z = new JSZip();
  z.file('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
  z.file('_rels/.rels', '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
  const cell = (t: string) => `<w:tc><w:p><w:r><w:t>${t}</w:t></w:r></w:p></w:tc>`;
  const table = `<w:tbl>${rows.map((r) => `<w:tr>${r.map(cell).join('')}</w:tr>`).join('')}</w:tbl>`;
  z.file('word/document.xml', `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${paragraph}</w:t></w:r></w:p>${table}</w:body></w:document>`);
  return z.generateAsync({ type: 'nodebuffer' });
}

export const MINUTE_TEXT = [
  'ناقش الأعضاء خطة الحملة وتكلفتها 500 دينار.',
  'تقرر اعتماد الخطة الاولى.',
  'تم تأجيل بند الشراكات.',
  'رفض المجلس طلب الدعم الخارجي.',
  'كلف الأستاذ خالد محمود بمتابعة الموردين.',
].join('\n');

/** Drives a minute through the whole wizard and the Secretariat's approval; returns its id. */
export async function approvedMinute(h: Harness, writer: string, secretariat: string, committeeCode = '02', text = MINUTE_TEXT): Promise<string> {
  const c = await h.call('POST', '/api/minutes', { committeeCode, title: 'اجتماع للاختبار', meetingDate: '2026-12-01' }, writer);
  const id = c.body.id as string;
  await h.call('POST', `/api/minutes/${id}/sources/text`, { text }, writer);
  await h.call('POST', `/api/minutes/${id}/extract`, {}, writer);
  await h.call('POST', `/api/minutes/${id}/lock-transcript`, {}, writer);
  const s = await h.call('POST', `/api/minutes/${id}/submit`, {}, writer);
  if (s.status !== 200) throw new Error(`submit failed: ${JSON.stringify(s.body)}`);
  const a = await h.call('POST', `/api/minutes/${id}/approve`, {}, secretariat);
  if (a.status !== 200) throw new Error(`approve failed: ${JSON.stringify(a.body)}`);
  return id;
}
