import { ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto';
import { AuditService } from '../audit/audit.service';
import { needKey } from '../common/access';
import { Ctx } from '../common/context';
import { config } from '../config';
import { DbService } from '../db/db';
import { STORAGE, Storage } from '../storage/storage.service';

const MAGIC = Buffer.from('JLI1');
const exportKey = () => createHash('sha256').update(Buffer.concat([Buffer.from('jli-export|'), config.encryptionKey()])).digest();

/** AES-256-GCM envelope: "JLI1" | iv(12) | tag(16) | ciphertext. Exported so a recovery tool can open a bundle. */
export function sealExport(plain: Buffer): Buffer {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', exportKey(), iv);
  const ct = Buffer.concat([c.update(plain), c.final()]);
  return Buffer.concat([MAGIC, iv, c.getAuthTag(), ct]);
}
export function openExport(sealed: Buffer): Buffer {
  if (!sealed.subarray(0, 4).equals(MAGIC)) throw new Error('not a JLI export');
  const d = createDecipheriv('aes-256-gcm', exportKey(), sealed.subarray(4, 16));
  d.setAuthTag(sealed.subarray(16, 32));
  return Buffer.concat([d.update(sealed.subarray(32)), d.final()]);
}

/**
 * The sovereign backup (spec 1.5): everything the institution decided and did, encrypted, so it can be kept
 * outside the platform. Private committee messages and audio files are deliberately left out.
 */
@Injectable()
export class ExportsService {
  constructor(private readonly dbs: DbService, private readonly audit: AuditService, @Inject(STORAGE) private readonly storage: Storage) {}

  private guard(ctx: Ctx) {
    needKey(ctx, 9);
    if (!ctx.effective.isSecretariat) throw new ForbiddenException('التصدير السيادي لأمانة السر فقط');
  }

  async create(ctx: Ctx) {
    this.guard(ctx);
    const q = async (sql: string) => (await this.dbs.pool.query(sql)).rows;
    const data = {
      format: 'jli-sovereign-backup/1',
      generatedAt: new Date().toISOString(),
      committees: await q('SELECT code, name_ar, status FROM committees ORDER BY code'),
      members: await q(`SELECT username, full_name_ar, status, created_at FROM members WHERE username <> 'system' ORDER BY created_at`),
      memberships: await q('SELECT m.username, c.committee_code, c.role FROM committee_memberships c JOIN members m ON m.id = c.member_id ORDER BY m.username'),
      minutes: await q(`SELECT p.meeting_ref, p.entity_code, p.version_number, p.approval_status, p.purified_transcript, p.detailed_minute_text, p.summary_minute_text, p.fidelity_check_status, p.committee_override_justification, mt.title, mt.meeting_date FROM meeting_minutes_pipeline p JOIN meetings mt ON mt.meeting_ref = p.meeting_ref ORDER BY mt.meeting_date`),
      minuteVersions: await q('SELECT p.meeting_ref, v.version_number, v.detailed_minute_text, v.summary_minute_text, v.reopen_reason, v.locked_at FROM minute_versions v JOIN meeting_minutes_pipeline p ON p.id = v.pipeline_id ORDER BY v.locked_at'),
      decisions: await q('SELECT committee_code, version_number, text, status, superseded_at FROM decisions ORDER BY created_at'),
      tasks: await q('SELECT t.committee_code, t.title, t.status, t.due_date, t.closed_at, u.username AS owner FROM tasks t JOIN members u ON u.id = t.owner_id ORDER BY t.created_at'),
      milestones: await q('SELECT committee_code, title, level, planned_date, actual_date FROM milestones ORDER BY planned_date'),
      agenda: await q('SELECT committee_code, title, status, reason FROM agenda_proposals ORDER BY created_at'),
      jointMeetings: await q('SELECT host_committee, partner_committee, title, proposed_at, status, partner_review FROM joint_meeting_requests ORDER BY created_at'),
      reports: await q(`SELECT type, period_start, period_end, status, content_json FROM reports WHERE status = 'published' ORDER BY period_end`),
      corrections: await q('SELECT error_details, previous_text, amended_text, causes, responsible, prevention FROM report_corrections ORDER BY created_at'),
      auditHead: (await q('SELECT seq, row_hash FROM audit_logs ORDER BY seq DESC LIMIT 1'))[0] ?? null,
    };
    const counts = Object.fromEntries(Object.entries(data).filter(([, v]) => Array.isArray(v)).map(([k, v]) => [k, (v as unknown[]).length]));
    const sealed = sealExport(Buffer.from(JSON.stringify(data), 'utf8'));
    const path = await this.storage.put(sealed, '.jlix');
    const checksum = createHash('sha256').update(sealed).digest('hex');
    return this.dbs.withClient(async (c) => {
      const r = await c.query('INSERT INTO data_exports (created_by, storage_path, checksum, size_bytes, counts_json) VALUES ($1,$2,$3,$4,$5) RETURNING id', [ctx.actor.id, path, checksum, sealed.length, JSON.stringify(counts)]);
      await this.audit.logRaw(c, { actorId: ctx.actor.id, action: 'export.created', target: `export:${r.rows[0].id}`, details: { checksum, counts }, ctx });
      return { id: r.rows[0].id as string, checksum, sizeBytes: sealed.length, counts };
    });
  }

  async list(ctx: Ctx) {
    this.guard(ctx);
    const r = await this.dbs.pool.query('SELECT e.id, e.checksum, e.size_bytes, e.counts_json, e.created_at, u.full_name_ar AS by FROM data_exports e JOIN members u ON u.id = e.created_by ORDER BY e.created_at DESC');
    return r.rows.map((x) => ({ id: x.id, checksum: x.checksum, sizeBytes: x.size_bytes, counts: x.counts_json, createdAt: x.created_at, by: x.by }));
  }

  async download(ctx: Ctx, id: string) {
    this.guard(ctx);
    const r = await this.dbs.pool.query('SELECT * FROM data_exports WHERE id = $1', [id]);
    if (!r.rowCount) throw new NotFoundException('التصدير غير موجود');
    const buf = await this.storage.get(r.rows[0].storage_path);
    if (createHash('sha256').update(buf).digest('hex') !== r.rows[0].checksum) throw new ForbiddenException('الملف المخزَّن لا يطابق بصمته: لا يُسلَّم');
    await this.audit.log({ actorId: ctx.actor.id, action: 'export.downloaded', target: `export:${id}`, ctx });
    return buf;
  }
}
