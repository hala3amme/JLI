import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { hasRole, inCommittee, needKey, needMember } from '../common/access';
import { Ctx } from '../common/context';
import { DbService } from '../db/db';
import { MinutesService } from '../minutes/minutes.service';

export const isCoordinator = (ctx: Ctx) =>
  ctx.effective.isSecretariat || ctx.effective.memberships.some((m) => ['coordinator', 'deputy_coordinator'].includes(m.role));

/** Committees propose items; the Coordinator's centre answers with accept, return, defer or reject (spec 5.2). */
@Injectable()
export class AgendaService {
  constructor(private readonly dbs: DbService, private readonly audit: AuditService, private readonly minutes: MinutesService) {}

  private needCoordinator(ctx: Ctx) {
    needKey(ctx, 7);
    if (!isCoordinator(ctx)) throw new ForbiddenException('هذا الإجراء للمنسق أو نائبه');
  }

  async propose(ctx: Ctx, i: { committeeCode: string; title: string; details?: string }) {
    needKey(ctx, 6);
    needMember(ctx, i.committeeCode);
    if (i.committeeCode === '00') throw new BadRequestException('الهيئة الإدارية لا ترفع بنوداً لنفسها');
    return this.dbs.withClient(async (c) => {
      const r = await c.query('INSERT INTO agenda_proposals (committee_code, title, details, proposed_by) VALUES ($1,$2,$3,$4) RETURNING id', [i.committeeCode, i.title, i.details ?? null, ctx.actor.id]);
      await this.audit.logRaw(c, { actorId: ctx.actor.id, action: 'agenda.proposed', target: `agenda:${r.rows[0].id}`, details: { title: i.title }, ctx });
      return { id: r.rows[0].id as string };
    });
  }

  async list(ctx: Ctx, status?: string) {
    const coordinator = ctx.effective.permissions.includes(7) && isCoordinator(ctx);
    const r = await this.dbs.pool.query('SELECT p.*, m.full_name_ar AS proposer FROM agenda_proposals p JOIN members m ON m.id = p.proposed_by ORDER BY p.created_at DESC');
    return r.rows
      .filter((p) => (coordinator || inCommittee(ctx, p.committee_code)) && (!status || p.status === status))
      .map((p) => ({ id: p.id, committeeCode: p.committee_code, title: p.title, details: p.details, status: p.status, reason: p.reason, sessionId: p.session_id, proposer: p.proposer, createdAt: p.created_at }));
  }

  async decide(ctx: Ctx, id: string, d: { action: 'accept' | 'return' | 'defer' | 'reject'; reason?: string; sessionId?: string }) {
    this.needCoordinator(ctx);
    const p = await this.dbs.pool.query('SELECT * FROM agenda_proposals WHERE id = $1', [id]);
    if (!p.rowCount) throw new NotFoundException('الاقتراح غير موجود');
    if (p.rows[0].status !== 'pending') throw new ConflictException('تم البتّ في هذا الاقتراح مسبقاً');
    if ((d.action === 'return' || d.action === 'reject') && !d.reason?.trim()) throw new BadRequestException('اكتب سبب الإعادة أو الرفض');
    if (d.action === 'accept') {
      if (!d.sessionId) throw new BadRequestException('اختر الجلسة التي يُدرج فيها البند');
      const s = await this.dbs.pool.query(`SELECT 1 FROM board_sessions WHERE id = $1 AND status = 'planned'`, [d.sessionId]);
      if (!s.rowCount) throw new BadRequestException('الجلسة غير موجودة أو انعقدت');
    }
    const status = { accept: 'accepted', return: 'returned', defer: 'deferred', reject: 'rejected' }[d.action];
    await this.dbs.withClient(async (c) => {
      await c.query('UPDATE agenda_proposals SET status = $2, reason = $3, session_id = $4, decided_by = $5, decided_at = NOW() WHERE id = $1', [id, status, d.reason ?? null, d.action === 'accept' ? d.sessionId : null, ctx.actor.id]);
      await this.audit.logRaw(c, { actorId: ctx.actor.id, action: `agenda.${status}`, target: `agenda:${id}`, details: { reason: d.reason ?? null, sessionId: d.sessionId ?? null }, ctx });
    });
    return { status };
  }

  async createSession(ctx: Ctx, i: { title: string; sessionDate: string }) {
    this.needCoordinator(ctx);
    return this.dbs.withClient(async (c) => {
      const r = await c.query('INSERT INTO board_sessions (title, session_date, created_by) VALUES ($1,$2,$3) RETURNING id', [i.title, i.sessionDate, ctx.actor.id]);
      await this.audit.logRaw(c, { actorId: ctx.actor.id, action: 'agenda.session_created', target: `session:${r.rows[0].id}`, details: i, ctx });
      return { id: r.rows[0].id as string };
    });
  }

  async sessions(ctx: Ctx) {
    const s = await this.dbs.pool.query('SELECT * FROM board_sessions ORDER BY session_date DESC');
    const items = await this.dbs.pool.query(`SELECT id, session_id, committee_code, title, details FROM agenda_proposals WHERE status = 'accepted' ORDER BY decided_at`);
    const visible = isCoordinator(ctx) || inCommittee(ctx, '00');
    if (!visible) throw new ForbiddenException('جدول أعمال الهيئة للمنسق وأعضاء الهيئة');
    return s.rows.map((x) => ({ id: x.id, title: x.title, sessionDate: x.session_date, status: x.status, items: items.rows.filter((i) => i.session_id === x.id).map((i) => ({ id: i.id, committeeCode: i.committee_code, title: i.title, details: i.details })) }));
  }

  /** "Import the coordinator's approved agenda": the Board's minute starts with the accepted items already in it. */
  async importToMinute(ctx: Ctx, minuteId: string, sessionId: string) {
    const s = await this.dbs.pool.query('SELECT * FROM board_sessions WHERE id = $1', [sessionId]);
    if (!s.rowCount) throw new NotFoundException('الجلسة غير موجودة');
    const items = await this.dbs.pool.query(`SELECT committee_code, title, details FROM agenda_proposals WHERE session_id = $1 AND status = 'accepted' ORDER BY decided_at`, [sessionId]);
    if (!items.rowCount) throw new BadRequestException('لا توجد بنود معتمدة لهذه الجلسة');
    const text = [`جدول أعمال الجلسة: ${s.rows[0].title}`, ...items.rows.map((i, n) => `${n + 1}. ${i.title} (لجنة ${i.committee_code})${i.details ? `: ${i.details}` : ''}`)].join('\n');
    const p = await this.dbs.pool.query('SELECT entity_code FROM meeting_minutes_pipeline WHERE id = $1', [minuteId]);
    if (!p.rowCount) throw new NotFoundException('المحضر غير موجود');
    if (p.rows[0].entity_code !== '00') throw new BadRequestException('استيراد الأجندة لمحضر الهيئة الإدارية فقط');
    if (!hasRole(ctx, '00', 'member', 'liaison', 'coordinator', 'deputy_coordinator', 'secretary', 'secretary_assistant') && !ctx.effective.isSecretariat) throw new ForbiddenException('لست من الهيئة الإدارية');
    return this.minutes.addText(ctx, minuteId, text);
  }
}
