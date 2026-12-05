import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { hasRole, inCommittee, needKey } from '../common/access';
import { Ctx } from '../common/context';
import { DbService } from '../db/db';
import { MinutesService } from '../minutes/minutes.service';

const COORD = ['coordinator', 'deputy_coordinator'];

/** Joint meetings between two committees, in the spec's two approvals: agree the date (A), then the joint minute (B). */
@Injectable()
export class JointService {
  constructor(private readonly dbs: DbService, private readonly audit: AuditService, private readonly minutes: MinutesService) {}

  private async load(id: string) {
    const r = await this.dbs.pool.query('SELECT * FROM joint_meeting_requests WHERE id = $1', [id]);
    if (!r.rowCount) throw new NotFoundException('الاجتماع المشترك غير موجود');
    return r.rows[0];
  }
  private involved(ctx: Ctx, j: { host_committee: string; partner_committee: string }) {
    return inCommittee(ctx, j.host_committee) || inCommittee(ctx, j.partner_committee) || ctx.effective.isSecretariat;
  }

  async create(ctx: Ctx, i: { hostCommittee: string; partnerCommittee: string; title: string; proposedAt: string }) {
    needKey(ctx, 7);
    if (!hasRole(ctx, i.hostCommittee, ...COORD)) throw new ForbiddenException('يطلب الاجتماع المشترك منسق اللجنة المضيفة أو نائبه');
    if (i.hostCommittee === i.partnerCommittee) throw new BadRequestException('اختر لجنة أخرى للاجتماع المشترك');
    const susp = await this.dbs.pool.query(`SELECT 1 FROM committees WHERE code = ANY($1) AND status = 'suspended'`, [[i.hostCommittee, i.partnerCommittee]]);
    if (susp.rowCount) throw new ConflictException('إحدى اللجنتين موقوفة');
    return this.dbs.withClient(async (c) => {
      const r = await c.query('INSERT INTO joint_meeting_requests (host_committee, partner_committee, title, proposed_at, created_by) VALUES ($1,$2,$3,$4,$5) RETURNING id', [i.hostCommittee, i.partnerCommittee, i.title, i.proposedAt, ctx.actor.id]);
      await this.audit.logRaw(c, { actorId: ctx.actor.id, action: 'joint.requested', target: `joint:${r.rows[0].id}`, details: i, ctx });
      return { id: r.rows[0].id as string };
    });
  }

  async list(ctx: Ctx) {
    const r = await this.dbs.pool.query('SELECT * FROM joint_meeting_requests ORDER BY created_at DESC');
    return r.rows.filter((j) => this.involved(ctx, j)).map(shape);
  }

  async view(ctx: Ctx, id: string) {
    const j = await this.load(id);
    if (!this.involved(ctx, j)) throw new ForbiddenException('لا تملك صلاحية الاطلاع');
    const resp = await this.dbs.pool.query('SELECT r.*, m.full_name_ar AS member FROM joint_meeting_responses r JOIN members m ON m.id = r.member_id WHERE request_id = $1 ORDER BY r.created_at', [id]);
    return { ...shape(j), responses: resp.rows.map((x) => ({ committeeCode: x.committee_code, member: x.member, action: x.action, proposedAt: x.proposed_at, reason: x.reason, createdAt: x.created_at })) };
  }

  /** Phase A: the side whose turn it is accepts, counter-proposes a time, or declines with a reason. */
  async respond(ctx: Ctx, id: string, r: { action: 'accept' | 'counter' | 'decline'; proposedAt?: string; reason?: string }) {
    needKey(ctx, 7);
    const j = await this.load(id);
    if (!['awaiting_partner', 'awaiting_host'].includes(j.status)) throw new ConflictException('لا ينتظر هذا الطلب رداً');
    const side = j.status === 'awaiting_partner' ? j.partner_committee : j.host_committee;
    if (!hasRole(ctx, side, ...COORD)) throw new ForbiddenException('الدور الآن على اللجنة الأخرى');
    if (r.action === 'decline' && !r.reason?.trim()) throw new BadRequestException('اكتب سبب الاعتذار');
    if (r.action === 'counter' && !r.proposedAt) throw new BadRequestException('اقترح موعداً بديلاً');
    const next = r.action === 'accept' ? 'confirmed' : r.action === 'decline' ? 'declined' : j.status === 'awaiting_partner' ? 'awaiting_host' : 'awaiting_partner';
    await this.dbs.withClient(async (c) => {
      await c.query('INSERT INTO joint_meeting_responses (request_id, committee_code, member_id, action, proposed_at, reason) VALUES ($1,$2,$3,$4,$5,$6)', [id, side, ctx.actor.id, r.action, r.proposedAt ?? null, r.reason ?? null]);
      await c.query('UPDATE joint_meeting_requests SET status = $2, proposed_at = COALESCE($3, proposed_at), decline_reason = $4 WHERE id = $1', [id, next, r.action === 'counter' ? r.proposedAt : null, r.action === 'decline' ? r.reason : null]);
      await this.audit.logRaw(c, { actorId: ctx.actor.id, action: `joint.${r.action}`, target: `joint:${id}`, details: { reason: r.reason ?? null, proposedAt: r.proposedAt ?? null }, ctx });
    });
    return { status: next };
  }

  /** Phase B starts: the host drafts the joint minute in the normal wizard, linked to this meeting. */
  async createMinute(ctx: Ctx, id: string) {
    const j = await this.load(id);
    if (j.status !== 'confirmed') throw new ConflictException('يُنشأ المحضر بعد تأكيد الموعد');
    if (j.minute_pipeline_id) throw new ConflictException('أُنشئ المحضر مسبقاً');
    const created = await this.minutes.create(ctx, { committeeCode: j.host_committee, title: `${j.title} (اجتماع مشترك)`, meetingDate: new Date(j.proposed_at).toISOString().slice(0, 10) });
    await this.dbs.withClient(async (c) => {
      await c.query('UPDATE meetings SET joint_request_id = $2 WHERE meeting_ref = $1', [created.meetingRef, id]);
      await c.query('UPDATE joint_meeting_requests SET minute_pipeline_id = $2 WHERE id = $1', [id, created.id]);
      await this.audit.logRaw(c, { actorId: ctx.actor.id, action: 'joint.minute_created', target: `joint:${id}`, details: { minuteId: created.id }, ctx });
    });
    return created;
  }

  /** The host sends the drafted minute to the partner for joint approval. */
  async sendToPartner(ctx: Ctx, id: string) {
    const j = await this.load(id);
    if (!j.minute_pipeline_id) throw new ConflictException('لا يوجد محضر مشترك بعد');
    if (!inCommittee(ctx, j.host_committee)) throw new ForbiddenException('الإرسال للجنة المضيفة');
    needKey(ctx, 3);
    if (!['none', 'returned'].includes(j.partner_review)) throw new ConflictException('المحضر عند الشريك أو أُنجز اعتماده');
    await this.dbs.withClient(async (c) => {
      await c.query(`UPDATE joint_meeting_requests SET partner_review = 'pending', partner_review_comments = NULL WHERE id = $1`, [id]);
      await this.audit.logRaw(c, { actorId: ctx.actor.id, action: 'joint.sent_to_partner', target: `joint:${id}`, ctx });
    });
    return { ok: true };
  }

  /** Partner's three buttons: joint approval, return with edits, or escalate a dispute to the Secretariat. */
  async review(ctx: Ctx, id: string, r: { action: 'approve' | 'return' | 'escalate'; comments?: string }) {
    needKey(ctx, 7);
    const j = await this.load(id);
    if (!hasRole(ctx, j.partner_committee, ...COORD)) throw new ForbiddenException('الاعتماد المشترك لمنسق اللجنة الشريكة');
    if (j.partner_review !== 'pending') throw new ConflictException('المحضر ليس بانتظار اعتماد الشريك');
    if (r.action !== 'approve' && !r.comments?.trim()) throw new BadRequestException('اكتب التعديلات المطلوبة أو سبب الخلاف');
    const status = { approve: 'approved', return: 'returned', escalate: 'escalated' }[r.action];
    await this.dbs.withClient(async (c) => {
      await c.query('UPDATE joint_meeting_requests SET partner_review = $2, partner_review_comments = $3 WHERE id = $1', [id, status, r.comments ?? null]);
      await this.audit.logRaw(c, { actorId: ctx.actor.id, action: `joint.review_${status}`, target: `joint:${id}`, details: { comments: r.comments ?? null }, ctx });
    });
    return { partnerReview: status };
  }
}

function shape(j: any) {
  return { id: j.id, hostCommittee: j.host_committee, partnerCommittee: j.partner_committee, title: j.title, proposedAt: j.proposed_at, status: j.status, declineReason: j.decline_reason, minuteId: j.minute_pipeline_id, partnerReview: j.partner_review, partnerReviewComments: j.partner_review_comments };
}
