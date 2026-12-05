import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { canSeeCommittee, hasRole, inCommittee, needKey, needMember } from '../common/access';
import { Ctx } from '../common/context';
import { DbService } from '../db/db';
import { AI_PROVIDER, AiProvider } from '../minutes/ai/ai.provider';

interface TaskRow { id: string; committee_code: string; title: string; description: string | null; owner_id: string; decision_id: string | null; due_date: string | null; status: string; closed_at: Date | null }

@Injectable()
export class TasksService {
  constructor(private readonly dbs: DbService, private readonly audit: AuditService, @Inject(AI_PROVIDER) private readonly ai: AiProvider) {}

  private async load(id: string): Promise<TaskRow> {
    const r = await this.dbs.pool.query('SELECT * FROM tasks WHERE id = $1', [id]);
    if (!r.rowCount) throw new NotFoundException('المهمة غير موجودة');
    return r.rows[0];
  }
  private async loadVisible(ctx: Ctx, id: string) {
    const t = await this.load(id);
    if (!canSeeCommittee(ctx, t.committee_code)) throw new ForbiddenException('لا تملك صلاحية الاطلاع على هذه المهمة');
    return t;
  }

  async create(ctx: Ctx, i: { committeeCode: string; title: string; description?: string; ownerId: string; dueDate?: string; decisionId?: string; milestoneId?: string }) {
    needKey(ctx, 5);
    needMember(ctx, i.committeeCode);
    const owner = await this.dbs.pool.query(
      `SELECT 1 FROM members m JOIN committee_memberships cm ON cm.member_id = m.id
       WHERE m.id = $1 AND m.status = 'active' AND cm.committee_code = $2 AND (cm.valid_to IS NULL OR cm.valid_to > NOW())`, [i.ownerId, i.committeeCode]);
    if (!owner.rowCount) throw new BadRequestException('مسؤول المهمة يجب أن يكون عضواً نشطاً في اللجنة');
    if (i.decisionId) {
      const d = await this.dbs.pool.query('SELECT committee_code, status, superseded_at FROM decisions WHERE id = $1', [i.decisionId]);
      if (!d.rowCount || d.rows[0].committee_code !== i.committeeCode) throw new BadRequestException('القرار غير موجود في هذه اللجنة');
    }
    if (i.milestoneId) {
      const m = await this.dbs.pool.query('SELECT committee_code FROM milestones WHERE id = $1', [i.milestoneId]);
      if (!m.rowCount || m.rows[0].committee_code !== i.committeeCode) throw new BadRequestException('المحطة غير موجودة في هذه اللجنة');
    }
    return this.dbs.withClient(async (c) => {
      const r = await c.query(
        `INSERT INTO tasks (committee_code, title, description, owner_id, created_by, decision_id, due_date, milestone_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
        [i.committeeCode, i.title, i.description ?? null, i.ownerId, ctx.actor.id, i.decisionId ?? null, i.dueDate ?? null, i.milestoneId ?? null]);
      await this.audit.logRaw(c, { actorId: ctx.actor.id, action: 'task.created', target: `task:${r.rows[0].id}`, details: { title: i.title, ownerId: i.ownerId }, ctx });
      return { id: r.rows[0].id as string };
    });
  }

  async list(ctx: Ctx, f: { committee?: string; mine?: boolean; status?: string }) {
    const r = await this.dbs.pool.query(
      `SELECT t.*, m.full_name_ar AS owner_name,
              EXISTS (SELECT 1 FROM task_dependencies d JOIN tasks b ON b.id = d.blocked_by_task_id WHERE d.task_id = t.id AND b.status <> 'closed') AS has_open_blockers
         FROM tasks t JOIN members m ON m.id = t.owner_id ORDER BY t.due_date NULLS LAST, t.created_at DESC`);
    return r.rows
      .filter((t) => canSeeCommittee(ctx, t.committee_code) && (!f.committee || t.committee_code === f.committee) && (!f.mine || t.owner_id === ctx.actor.id) && (!f.status || t.status === f.status))
      .map((t) => ({ id: t.id, committeeCode: t.committee_code, title: t.title, ownerId: t.owner_id, ownerName: t.owner_name, dueDate: t.due_date, status: t.status, hasOpenBlockers: t.has_open_blockers, overdue: !!t.due_date && t.status !== 'closed' && new Date(t.due_date) < new Date(new Date().toDateString()) }));
  }

  async view(ctx: Ctx, id: string) {
    const t = await this.loadVisible(ctx, id);
    const ev = await this.dbs.pool.query(`SELECT e.id, e.note, e.ai_summary, e.review_outcome, e.review_note, e.created_at, m.full_name_ar AS author FROM task_evidence e JOIN members m ON m.id = e.author_id WHERE e.task_id = $1 ORDER BY e.created_at`, [id]);
    const bl = await this.dbs.pool.query(`SELECT b.id, b.title, b.status FROM task_dependencies d JOIN tasks b ON b.id = d.blocked_by_task_id WHERE d.task_id = $1`, [id]);
    const owner = await this.dbs.pool.query('SELECT full_name_ar FROM members WHERE id = $1', [t.owner_id]);
    return {
      id: t.id, committeeCode: t.committee_code, title: t.title, description: t.description, ownerId: t.owner_id, ownerName: owner.rows[0].full_name_ar,
      dueDate: t.due_date, status: t.status, decisionId: t.decision_id,
      evidence: ev.rows.map((e) => ({ id: e.id, note: e.note, aiSummary: e.ai_summary, reviewOutcome: e.review_outcome, reviewNote: e.review_note, createdAt: e.created_at, author: e.author })),
      blockedBy: bl.rows,
    };
  }

  async setStatus(ctx: Ctx, id: string, status: 'open' | 'in_progress' | 'blocked') {
    const t = await this.loadVisible(ctx, id);
    if (t.owner_id !== ctx.actor.id) {
      needKey(ctx, 5);
      needMember(ctx, t.committee_code);
    }
    if (t.status === 'closed') throw new ConflictException('المهمة مغلقة');
    if (t.status === 'pending_review') throw new ConflictException('المهمة بانتظار المراجعة');
    await this.dbs.withClient(async (c) => {
      await c.query('UPDATE tasks SET status = $2 WHERE id = $1', [id, status]);
      await this.audit.logRaw(c, { actorId: ctx.actor.id, action: 'task.status_changed', target: `task:${id}`, details: { from: t.status, to: status }, ctx });
    });
    return { ok: true };
  }

  async addBlocker(ctx: Ctx, id: string, blockedBy: string) {
    const t = await this.loadVisible(ctx, id);
    if (t.owner_id !== ctx.actor.id) { needKey(ctx, 5); needMember(ctx, t.committee_code); }
    if (id === blockedBy) throw new BadRequestException('لا يمكن أن تعلّق المهمة بنفسها');
    const b = await this.load(blockedBy);
    // a cycle would make both tasks wait on each other forever
    const cyc = await this.dbs.pool.query(
      `WITH RECURSIVE chain(id) AS (SELECT blocked_by_task_id FROM task_dependencies WHERE task_id = $2
         UNION SELECT d.blocked_by_task_id FROM task_dependencies d JOIN chain ON d.task_id = chain.id)
       SELECT 1 FROM chain WHERE id = $1`, [id, blockedBy]);
    if (cyc.rowCount) throw new ConflictException('هذا الارتباط يخلق حلقة تعطيل متبادلة');
    await this.dbs.withClient(async (c) => {
      await c.query('INSERT INTO task_dependencies (task_id, blocked_by_task_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [id, b.id]);
      await c.query(`UPDATE tasks SET status = 'blocked' WHERE id = $1 AND status IN ('open', 'in_progress')`, [id]);
      await this.audit.logRaw(c, { actorId: ctx.actor.id, action: 'task.blocked_by', target: `task:${id}`, details: { blockedBy }, ctx });
    });
    return { ok: true };
  }

  /** The owner submits proof; the AI gives a first look only, and the task waits for a human reviewer. */
  async submitEvidence(ctx: Ctx, id: string, note: string) {
    const t = await this.loadVisible(ctx, id);
    if (t.owner_id !== ctx.actor.id) throw new ForbiddenException('رفع الدليل لمسؤول المهمة فقط');
    if (t.status === 'closed') throw new ConflictException('المهمة مغلقة');
    if (t.status === 'pending_review') throw new ConflictException('المهمة بانتظار المراجعة');
    const summary = await this.ai.precheckEvidence({ title: t.title }, note);
    return this.dbs.withClient(async (c) => {
      const r = await c.query('INSERT INTO task_evidence (task_id, author_id, note, ai_summary) VALUES ($1,$2,$3,$4) RETURNING id', [id, ctx.actor.id, note, summary]);
      await c.query(`UPDATE tasks SET status = 'pending_review' WHERE id = $1`, [id]);
      await this.audit.logRaw(c, { actorId: ctx.actor.id, action: 'task.evidence_submitted', target: `task:${id}`, ctx });
      return { id: r.rows[0].id as string, aiSummary: summary };
    });
  }

  /** Only a person closes a task, and never its own owner. The AI summary is advice, not a decision. */
  async review(ctx: Ctx, id: string, outcome: 'close' | 'reject', note?: string) {
    const t = await this.loadVisible(ctx, id);
    needKey(ctx, 5);
    if (!ctx.effective.isSecretariat && !hasRole(ctx, t.committee_code, 'coordinator', 'deputy_coordinator', 'liaison')) {
      throw new ForbiddenException('المراجعة للمنسق أو ضابط الارتباط أو أمانة السر');
    }
    if (t.owner_id === ctx.actor.id) throw new ForbiddenException('لا يراجع المسؤول مهمته بنفسه');
    if (t.status !== 'pending_review') throw new ConflictException('المهمة ليست بانتظار المراجعة');
    const open = await this.dbs.pool.query(`SELECT 1 FROM task_dependencies d JOIN tasks b ON b.id = d.blocked_by_task_id WHERE d.task_id = $1 AND b.status <> 'closed'`, [id]);
    if (outcome === 'close' && open.rowCount) throw new ConflictException('توجد مهام معلِّقة لم تُغلق بعد');
    await this.dbs.withClient(async (c) => {
      await c.query(`UPDATE task_evidence SET review_outcome = $2, review_note = $3, reviewed_by = $4 WHERE id = (SELECT id FROM task_evidence WHERE task_id = $1 ORDER BY created_at DESC LIMIT 1)`,
        [id, outcome === 'close' ? 'closed' : 'rejected', note ?? null, ctx.actor.id]);
      if (outcome === 'close') await c.query(`UPDATE tasks SET status = 'closed', closed_at = NOW(), closed_by = $2 WHERE id = $1`, [id, ctx.actor.id]);
      else await c.query(`UPDATE tasks SET status = 'in_progress' WHERE id = $1`, [id]);
      await this.audit.logRaw(c, { actorId: ctx.actor.id, action: outcome === 'close' ? 'task.closed' : 'task.review_rejected', target: `task:${id}`, details: { note: note ?? null }, ctx });
    });
    return { ok: true };
  }

  async decisions(ctx: Ctx, committee?: string) {
    const r = await this.dbs.pool.query(`SELECT d.id, d.committee_code, d.text, d.status, d.version_number, m.title FROM decisions d JOIN meeting_minutes_pipeline p ON p.id = d.pipeline_id JOIN meetings m ON m.meeting_ref = p.meeting_ref WHERE d.superseded_at IS NULL ORDER BY d.created_at DESC`);
    return r.rows.filter((d) => canSeeCommittee(ctx, d.committee_code) && (!committee || d.committee_code === committee))
      .map((d) => ({ id: d.id, committeeCode: d.committee_code, text: d.text, status: d.status, versionNumber: d.version_number, meetingTitle: d.title }));
  }

  /** Say-Do ratio (spec 5.3): of the decisions approved, how many tasks linked to them were actually closed. */
  async sayDo(ctx: Ctx, committee: string) {
    if (!canSeeCommittee(ctx, committee)) throw new ForbiddenException('لا تملك صلاحية الاطلاع');
    const d = await this.dbs.pool.query(`SELECT COUNT(*)::int AS approved FROM decisions WHERE committee_code = $1 AND status = 'approved' AND superseded_at IS NULL`, [committee]);
    const t = await this.dbs.pool.query(
      `SELECT COUNT(DISTINCT d.id)::int AS done FROM decisions d JOIN tasks t ON t.decision_id = d.id
        WHERE d.committee_code = $1 AND d.status = 'approved' AND d.superseded_at IS NULL
          AND NOT EXISTS (SELECT 1 FROM tasks x WHERE x.decision_id = d.id AND x.status <> 'closed')`, [committee]);
    const approved = d.rows[0].approved as number;
    const delivered = t.rows[0].done as number;
    return { committeeCode: committee, approved, delivered, ratio: approved ? Math.round((delivered / approved) * 1000) / 10 : null };
  }
}
