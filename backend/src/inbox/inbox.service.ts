import { ForbiddenException, Injectable } from '@nestjs/common';
import { COMMITTEES } from '@jli/shared';
import { hasRole } from '../common/access';
import { Ctx } from '../common/context';
import { DbService } from '../db/db';
import { isCoordinator } from '../agenda/agenda.service';

export interface InboxItem { kind: string; title: string; link: string; dueAt?: string | null; overdue?: boolean }

/** "Required of you now" (spec 2.1, group 1): everything waiting for this person's button press, nothing else. */
@Injectable()
export class InboxService {
  constructor(private readonly dbs: DbService) {}

  async mine(ctx: Ctx): Promise<InboxItem[]> {
    const q = (sql: string, p: unknown[] = []) => this.dbs.pool.query(sql, p).then((r) => r.rows);
    const codes = ctx.effective.memberships.map((m) => m.committeeCode);
    const perms = ctx.effective.permissions;
    const items: InboxItem[] = [];
    const now = Date.now();

    for (const t of await q(`SELECT id, title, due_date, status FROM tasks WHERE owner_id = $1 AND status IN ('open','in_progress','blocked') ORDER BY due_date NULLS LAST`, [ctx.actor.id])) {
      items.push({ kind: 'task', title: `مهمة: ${t.title}`, link: `/tasks/${t.id}`, dueAt: t.due_date, overdue: !!t.due_date && new Date(t.due_date).getTime() < now - 86_400_000 });
    }
    if (perms.includes(5) && (ctx.effective.isSecretariat || ctx.effective.memberships.some((m) => ['coordinator', 'deputy_coordinator', 'liaison'].includes(m.role)))) {
      for (const t of await q(`SELECT id, title, committee_code FROM tasks WHERE status = 'pending_review' AND owner_id <> $1`, [ctx.actor.id])) {
        if (ctx.effective.isSecretariat || hasRole(ctx, t.committee_code, 'coordinator', 'deputy_coordinator', 'liaison')) items.push({ kind: 'task_review', title: `مراجعة دليل إنجاز: ${t.title}`, link: `/tasks/${t.id}` });
      }
    }
    if (perms.includes(1) || perms.includes(3)) {
      for (const m of await q(`SELECT p.id, mt.title, p.entity_code, p.approval_status, p.wizard_step FROM meeting_minutes_pipeline p JOIN meetings mt ON mt.meeting_ref = p.meeting_ref WHERE p.approval_status IN ('draft','returned_word_comments') AND p.entity_code = ANY($1)`, [codes])) {
        items.push({ kind: 'minute', title: `${m.approval_status === 'returned_word_comments' ? 'محضر أُعيد بتعليقات' : 'محضر لم يكتمل'}: ${m.title}`, link: `/minutes/${m.id}` });
      }
    }
    if (perms.includes(7) && isCoordinator(ctx)) {
      for (const p of await q(`SELECT id, title, committee_code FROM agenda_proposals WHERE status = 'pending'`)) items.push({ kind: 'agenda', title: `مقترح بند أجندة من لجنة ${p.committee_code}: ${p.title}`, link: '/agenda' });
      for (const j of await q(`SELECT * FROM joint_meeting_requests WHERE status IN ('awaiting_partner','awaiting_host') OR partner_review = 'pending'`)) {
        const side = j.status === 'awaiting_partner' ? j.partner_committee : j.status === 'awaiting_host' ? j.host_committee : j.partner_committee;
        if (hasRole(ctx, side, 'coordinator', 'deputy_coordinator')) {
          items.push({ kind: 'joint', title: j.partner_review === 'pending' && j.status === 'confirmed' ? `اعتماد محضر مشترك: ${j.title}` : `رد على اجتماع مشترك: ${j.title}`, link: `/joint/${j.id}` });
        }
      }
    }
    if (perms.includes(12)) {
      for (const a of await q(`SELECT a.id, t.committee_a, t.committee_b FROM access_permits a JOIN message_threads t ON t.id = a.thread_id WHERE a.status = 'pending'`)) {
        if (hasRole(ctx, a.committee_a, 'coordinator', 'deputy_coordinator') || hasRole(ctx, a.committee_b, 'coordinator', 'deputy_coordinator')) items.push({ kind: 'permit', title: `طلب إذن اطلاع على مراسلات بين ${a.committee_a} و ${a.committee_b}`, link: '/messages' });
      }
    }
    if (ctx.effective.isSecretariat) {
      for (const m of await q(`SELECT p.id, mt.title, p.sla_due_at FROM meeting_minutes_pipeline p JOIN meetings mt ON mt.meeting_ref = p.meeting_ref WHERE p.approval_status = 'submitted_to_secretariat' ORDER BY p.sla_due_at`)) {
        items.push({ kind: 'approval', title: `محضر بانتظار الاعتماد: ${m.title}`, link: `/inbox/${m.id}`, dueAt: m.sla_due_at, overdue: new Date(m.sla_due_at).getTime() < now });
      }
      for (const r of await q(`SELECT r.id, r.pipeline_id, r.sla_due_at, mt.title FROM minute_reopen_requests r JOIN meeting_minutes_pipeline p ON p.id = r.pipeline_id JOIN meetings mt ON mt.meeting_ref = p.meeting_ref WHERE r.status = 'pending'`)) {
        items.push({ kind: 'reopen', title: `طلب إعادة فتح: ${r.title}`, link: '/inbox', dueAt: r.sla_due_at, overdue: new Date(r.sla_due_at).getTime() < now });
      }
    }
    return items;
  }

  /** Live six-committee radar for the Command Center (spec 4.1, wing 2). */
  async radar(ctx: Ctx) {
    if (!ctx.effective.isSecretariat) throw new ForbiddenException('الرادار لأمانة السر فقط');
    const [tasks, minutes, decisions] = await Promise.all([
      this.dbs.pool.query(`SELECT committee_code, COUNT(*) FILTER (WHERE status <> 'closed')::int AS open, COUNT(*) FILTER (WHERE status = 'closed')::int AS closed, COUNT(*) FILTER (WHERE status <> 'closed' AND due_date < CURRENT_DATE)::int AS overdue FROM tasks GROUP BY committee_code`),
      this.dbs.pool.query(`SELECT entity_code AS committee_code, COUNT(*) FILTER (WHERE approval_status = 'submitted_to_secretariat')::int AS awaiting, COUNT(*) FILTER (WHERE approval_status = 'locked_published')::int AS approved FROM meeting_minutes_pipeline GROUP BY entity_code`),
      this.dbs.pool.query(`SELECT d.committee_code, COUNT(*)::int AS approved, COUNT(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM tasks t WHERE t.decision_id = d.id AND t.status <> 'closed') AND EXISTS (SELECT 1 FROM tasks t WHERE t.decision_id = d.id))::int AS delivered FROM decisions d WHERE d.status = 'approved' AND d.superseded_at IS NULL GROUP BY d.committee_code`),
    ]);
    return COMMITTEES.map((c) => {
      const t = tasks.rows.find((x) => x.committee_code === c.code) ?? { open: 0, closed: 0, overdue: 0 };
      const m = minutes.rows.find((x) => x.committee_code === c.code) ?? { awaiting: 0, approved: 0 };
      const d = decisions.rows.find((x) => x.committee_code === c.code) ?? { approved: 0, delivered: 0 };
      const total = t.open + t.closed;
      return {
        committeeCode: c.code, suspended: c.suspended, openTasks: t.open, closedTasks: t.closed, overdueTasks: t.overdue,
        completionPct: total ? Math.round((t.closed / total) * 100) : null,
        minutesAwaiting: m.awaiting, minutesApproved: m.approved,
        sayDo: d.approved ? Math.round((d.delivered / d.approved) * 1000) / 10 : null,
      };
    });
  }
}
