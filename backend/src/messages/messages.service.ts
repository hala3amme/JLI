import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { hasRole, inCommittee, needKey, needMember } from '../common/access';
import { Ctx } from '../common/context';
import { DbService } from '../db/db';

const MASK = 'محتوى محادثة خاصة محجوب في وضع المعاينة، ويتطلب إذن اطلاع رسمي';
const PERMIT_DAYS = 7;

/**
 * Private channels between two committees (spec 1.4): only the two sides read them, not even the Secretariat,
 * unless a documented access permit is approved. Messages are append-only.
 */
@Injectable()
export class MessagesService {
  constructor(private readonly dbs: DbService, private readonly audit: AuditService) {}

  private pair(a: string, b: string): [string, string] { return a < b ? [a, b] : [b, a]; }
  private async thread(id: string) {
    const r = await this.dbs.pool.query('SELECT * FROM message_threads WHERE id = $1', [id]);
    if (!r.rowCount) throw new NotFoundException('المحادثة غير موجودة');
    return r.rows[0];
  }
  private participant(ctx: Ctx, t: { committee_a: string; committee_b: string }) {
    return inCommittee(ctx, t.committee_a) || inCommittee(ctx, t.committee_b);
  }

  /** Thread list: only the ones the member's own committees take part in. Contents are not included. */
  async threads(ctx: Ctx) {
    const r = await this.dbs.pool.query(`SELECT t.*, (SELECT COUNT(*)::int FROM messages m WHERE m.thread_id = t.id) AS count, (SELECT MAX(created_at) FROM messages m WHERE m.thread_id = t.id) AS last_at FROM message_threads t ORDER BY last_at DESC NULLS LAST`);
    return r.rows.filter((t) => this.participant(ctx, t)).map((t) => ({ id: t.id, committeeA: t.committee_a, committeeB: t.committee_b, count: t.count, lastAt: t.last_at }));
  }

  /** Metadata only (who talks to whom, how many messages), so the Secretariat knows what it may ask a permit for. */
  async allThreads(ctx: Ctx) {
    if (!ctx.effective.isSecretariat) throw new ForbiddenException('لأمانة السر فقط');
    const r = await this.dbs.pool.query(`SELECT t.*, (SELECT COUNT(*)::int FROM messages m WHERE m.thread_id = t.id) AS count FROM message_threads t ORDER BY t.created_at`);
    const permits = await this.dbs.pool.query(`SELECT thread_id, status, expires_at FROM access_permits WHERE requested_by = $1 ORDER BY created_at`, [ctx.actor.id]);
    return r.rows.map((t) => {
      const last = permits.rows.filter((p) => p.thread_id === t.id).pop();
      const permit = !last ? 'none' : last.status === 'approved' ? (new Date(last.expires_at) > new Date() ? 'approved' : 'expired') : last.status;
      return { id: t.id, committeeA: t.committee_a, committeeB: t.committee_b, count: t.count, permit };
    });
  }

  async send(ctx: Ctx, withCommittee: string, m: { fromCommittee: string; body: string }) {
    needKey(ctx, 12);
    needMember(ctx, m.fromCommittee);
    if (m.fromCommittee === withCommittee) throw new BadRequestException('اختر لجنة أخرى');
    const ex = await this.dbs.pool.query(`SELECT 1 FROM committees WHERE code = $1 AND status = 'active'`, [withCommittee]);
    if (!ex.rowCount) throw new BadRequestException('اللجنة المقابلة غير موجودة أو موقوفة');
    const [a, b] = this.pair(m.fromCommittee, withCommittee);
    return this.dbs.withClient(async (c) => {
      const t = await c.query('INSERT INTO message_threads (committee_a, committee_b) VALUES ($1,$2) ON CONFLICT (committee_a, committee_b) DO UPDATE SET committee_a = EXCLUDED.committee_a RETURNING id', [a, b]);
      const r = await c.query('INSERT INTO messages (thread_id, from_committee, sender_id, body) VALUES ($1,$2,$3,$4) RETURNING id', [t.rows[0].id, m.fromCommittee, ctx.actor.id, m.body]);
      // the audit row records that a message was sent, never its content
      await this.audit.logRaw(c, { actorId: ctx.actor.id, action: 'message.sent', target: `thread:${t.rows[0].id}`, details: { from: m.fromCommittee, to: withCommittee }, ctx });
      return { threadId: t.rows[0].id as string, id: r.rows[0].id as string };
    });
  }

  async read(ctx: Ctx, id: string) {
    const t = await this.thread(id);
    const mine = this.participant(ctx, t);
    let viaPermit = false;
    if (!mine) {
      if (!ctx.effective.isSecretariat) throw new ForbiddenException('هذه محادثة خاصة بين لجنتين');
      const p = await this.dbs.pool.query(`SELECT 1 FROM access_permits WHERE thread_id = $1 AND requested_by = $2 AND status = 'approved' AND expires_at > NOW()`, [id, ctx.actor.id]);
      if (!p.rowCount) throw new ForbiddenException('الاطلاع على المراسلات البينية يتطلب إذن اطلاع رسمياً');
      viaPermit = true;
    }
    const m = await this.dbs.pool.query('SELECT m.*, u.full_name_ar AS sender FROM messages m JOIN members u ON u.id = m.sender_id WHERE thread_id = $1 ORDER BY m.created_at', [id]);
    if (viaPermit) await this.audit.log({ actorId: ctx.actor.id, action: 'message.read_with_permit', target: `thread:${id}`, ctx });
    const masked = !!ctx.viewAs;
    return {
      id, committeeA: t.committee_a, committeeB: t.committee_b, masked,
      messages: m.rows.map((x) => ({ id: x.id, fromCommittee: x.from_committee, sender: x.sender, body: masked ? MASK : x.body, createdAt: x.created_at })),
    };
  }

  async requestAccess(ctx: Ctx, id: string, reason: string) {
    if (!ctx.effective.isSecretariat) throw new ForbiddenException('طلب الاطلاع لأمانة السر');
    const t = await this.thread(id);
    if (this.participant(ctx, t)) throw new BadRequestException('أنت طرف في هذه المحادثة أصلاً');
    const open = await this.dbs.pool.query(`SELECT 1 FROM access_permits WHERE thread_id = $1 AND requested_by = $2 AND status = 'pending'`, [id, ctx.actor.id]);
    if (open.rowCount) throw new ConflictException('يوجد طلب اطلاع معلّق');
    return this.dbs.withClient(async (c) => {
      const r = await c.query('INSERT INTO access_permits (thread_id, requested_by, reason) VALUES ($1,$2,$3) RETURNING id', [id, ctx.actor.id, reason]);
      await this.audit.logRaw(c, { actorId: ctx.actor.id, action: 'message.access_requested', target: `thread:${id}`, details: { reason }, ctx });
      return { id: r.rows[0].id as string };
    });
  }

  /** Approved by a coordinator of either committee in the thread (plan open question: who may grant the permit). */
  async decideAccess(ctx: Ctx, permitId: string, approve: boolean) {
    needKey(ctx, 12);
    const p = await this.dbs.pool.query('SELECT * FROM access_permits WHERE id = $1', [permitId]);
    if (!p.rowCount) throw new NotFoundException('الطلب غير موجود');
    if (p.rows[0].status !== 'pending') throw new ConflictException('تم البتّ في الطلب مسبقاً');
    const t = await this.thread(p.rows[0].thread_id);
    if (!hasRole(ctx, t.committee_a, 'coordinator', 'deputy_coordinator') && !hasRole(ctx, t.committee_b, 'coordinator', 'deputy_coordinator')) {
      throw new ForbiddenException('الموافقة لمنسق إحدى اللجنتين الطرفين');
    }
    await this.dbs.withClient(async (c) => {
      const expires = approve ? new Date(Date.now() + PERMIT_DAYS * 86_400_000) : null;
      await c.query('UPDATE access_permits SET status = $2, decided_by = $3, decided_at = NOW(), expires_at = $4 WHERE id = $1', [permitId, approve ? 'approved' : 'rejected', ctx.actor.id, expires]);
      await this.audit.logRaw(c, { actorId: ctx.actor.id, action: approve ? 'message.access_approved' : 'message.access_rejected', target: `thread:${t.id}`, details: { permitId, days: PERMIT_DAYS }, ctx });
    });
    return { ok: true };
  }

  /** Permit requests waiting for this member as a coordinator of one of the two committees. */
  async pendingPermits(ctx: Ctx) {
    const r = await this.dbs.pool.query(`SELECT a.id, a.reason, a.created_at, t.committee_a, t.committee_b FROM access_permits a JOIN message_threads t ON t.id = a.thread_id WHERE a.status = 'pending' ORDER BY a.created_at`);
    return r.rows.filter((a) => hasRole(ctx, a.committee_a, 'coordinator', 'deputy_coordinator') || hasRole(ctx, a.committee_b, 'coordinator', 'deputy_coordinator'))
      .map((a) => ({ id: a.id, reason: a.reason, createdAt: a.created_at, committeeA: a.committee_a, committeeB: a.committee_b }));
  }
}
