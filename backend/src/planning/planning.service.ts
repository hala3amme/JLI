import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { canSeeCommittee, inCommittee, needKey } from '../common/access';
import { Ctx } from '../common/context';
import { DbService } from '../db/db';
import { Bucket, Level, bucketOf, daysBetween } from './buckets';

const today = () => new Date().toISOString().slice(0, 10);
const day = (d: unknown) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10));

/** Plan versus reality at four levels, with drift detection and the horizontal and vertical conflict detector (spec 5.4). */
@Injectable()
export class PlanningService {
  constructor(private readonly dbs: DbService, private readonly audit: AuditService) {}

  private canPlan(ctx: Ctx, code: string) {
    needKey(ctx, 5);
    if (!ctx.effective.isSecretariat && !inCommittee(ctx, code)) throw new ForbiddenException('هذه المحطة تخص لجنة ليست لجنتك');
  }

  async create(ctx: Ctx, i: { committeeCode: string; title: string; level: Level; plannedDate: string; decisionId?: string; parentId?: string }) {
    this.canPlan(ctx, i.committeeCode);
    const susp = await this.dbs.pool.query(`SELECT 1 FROM committees WHERE code = $1 AND status = 'suspended'`, [i.committeeCode]);
    if (susp.rowCount) throw new ConflictException('اللجنة موقوفة (قراءة فقط)');
    if (i.decisionId) {
      const d = await this.dbs.pool.query('SELECT committee_code FROM decisions WHERE id = $1', [i.decisionId]);
      if (!d.rowCount || d.rows[0].committee_code !== i.committeeCode) throw new BadRequestException('القرار غير موجود في هذه اللجنة');
    }
    if (i.parentId) {
      const p = await this.dbs.pool.query('SELECT committee_code FROM milestones WHERE id = $1', [i.parentId]);
      if (!p.rowCount) throw new BadRequestException('المحطة الأم غير موجودة');
    }
    return this.dbs.withClient(async (c) => {
      const r = await c.query('INSERT INTO milestones (committee_code, title, level, planned_date, decision_id, parent_id, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id',
        [i.committeeCode, i.title, i.level, i.plannedDate, i.decisionId ?? null, i.parentId ?? null, ctx.actor.id]);
      await this.audit.logRaw(c, { actorId: ctx.actor.id, action: 'milestone.created', target: `milestone:${r.rows[0].id}`, details: { title: i.title, level: i.level, plannedDate: i.plannedDate }, ctx });
      return { id: r.rows[0].id as string };
    });
  }

  async complete(ctx: Ctx, id: string, actualDate: string) {
    const m = await this.dbs.pool.query('SELECT * FROM milestones WHERE id = $1', [id]);
    if (!m.rowCount) throw new NotFoundException('المحطة غير موجودة');
    this.canPlan(ctx, m.rows[0].committee_code);
    if (m.rows[0].actual_date) throw new ConflictException('سُجّل إنجاز هذه المحطة مسبقاً');
    await this.dbs.withClient(async (c) => {
      await c.query('UPDATE milestones SET actual_date = $2 WHERE id = $1', [id, actualDate]);
      await this.audit.logRaw(c, { actorId: ctx.actor.id, action: 'milestone.completed', target: `milestone:${id}`, details: { actualDate }, ctx });
    });
    return { ok: true };
  }

  private async rows(ctx: Ctx, committee?: string) {
    const r = await this.dbs.pool.query('SELECT * FROM milestones ORDER BY planned_date, created_at');
    return r.rows.filter((m) => canSeeCommittee(ctx, m.committee_code) && (!committee || m.committee_code === committee));
  }

  async list(ctx: Ctx, committee?: string) {
    return (await this.rows(ctx, committee)).map((m) => shape(m));
  }

  /** Planned against actual per period, with every milestone that drifted from its plan. */
  async timeline(ctx: Ctx, level: Level, committee?: string) {
    const ms = (await this.rows(ctx, committee)).filter((m) => m.level === level);
    const now = today();
    const buckets = new Map<string, Bucket & { planned: number; completed: number; onTime: number; late: number; overdue: number }>();
    const slot = (d: string) => {
      const b = bucketOf(d, level);
      if (!buckets.has(b.key)) buckets.set(b.key, { ...b, planned: 0, completed: 0, onTime: 0, late: 0, overdue: 0 });
      return buckets.get(b.key)!;
    };
    const drift: { id: string; title: string; committeeCode: string; plannedDate: string; actualDate: string | null; driftDays: number; state: 'late' | 'overdue' }[] = [];
    for (const m of ms) {
      const planned = day(m.planned_date);
      const actual = m.actual_date ? day(m.actual_date) : null;
      const p = slot(planned);
      p.planned++;
      if (actual) {
        slot(actual).completed++;
        if (actual <= planned) p.onTime++;
        else { p.late++; drift.push({ id: m.id, title: m.title, committeeCode: m.committee_code, plannedDate: planned, actualDate: actual, driftDays: daysBetween(planned, actual), state: 'late' }); }
      } else if (planned < now) {
        p.overdue++;
        drift.push({ id: m.id, title: m.title, committeeCode: m.committee_code, plannedDate: planned, actualDate: null, driftDays: daysBetween(planned, now), state: 'overdue' });
      }
    }
    return { level, buckets: [...buckets.values()].sort((a, b) => a.start.localeCompare(b.start)), drift: drift.sort((a, b) => b.driftDays - a.driftDays) };
  }

  /**
   * Horizontal: the same person due on two open tasks the same day, or one committee with two joint meetings within
   * two hours. Vertical: a task due after the milestone it serves, or a child milestone planned after its parent.
   * Only approved, recorded data is considered, so unapproved drafts never leak into the detector.
   */
  async conflicts(ctx: Ctx) {
    needKey(ctx, 5);
    const out: { kind: 'horizontal' | 'vertical'; title: string; committeeCodes: string[]; date: string; items: string[] }[] = [];
    const overload = await this.dbs.pool.query(`
      SELECT t.owner_id, m.full_name_ar AS owner, t.due_date, ARRAY_AGG(t.title ORDER BY t.title) AS titles, ARRAY_AGG(DISTINCT t.committee_code) AS committees
        FROM tasks t JOIN members m ON m.id = t.owner_id
       WHERE t.status <> 'closed' AND t.due_date IS NOT NULL
       GROUP BY t.owner_id, m.full_name_ar, t.due_date HAVING COUNT(*) > 1`);
    for (const r of overload.rows) out.push({ kind: 'horizontal', title: `${r.owner}: ${r.titles.length} مهام بموعد واحد`, committeeCodes: r.committees, date: day(r.due_date), items: r.titles });
    const joint = await this.dbs.pool.query(`
      SELECT a.title AS a_title, b.title AS b_title, a.proposed_at, a.host_committee AS code
        FROM joint_meeting_requests a JOIN joint_meeting_requests b
          ON a.id < b.id AND a.host_committee = b.host_committee AND a.status <> 'declined' AND b.status <> 'declined'
         AND ABS(EXTRACT(EPOCH FROM (a.proposed_at - b.proposed_at))) < 7200`);
    for (const r of joint.rows) out.push({ kind: 'horizontal', title: 'اجتماعان مشتركان متقاربان للجنة نفسها', committeeCodes: [r.code], date: day(r.proposed_at), items: [r.a_title, r.b_title] });
    const late = await this.dbs.pool.query(`
      SELECT t.title AS task, t.due_date, t.committee_code, m.title AS milestone, m.planned_date
        FROM tasks t JOIN milestones m ON m.id = t.milestone_id WHERE t.due_date > m.planned_date AND t.status <> 'closed'`);
    for (const r of late.rows) out.push({ kind: 'vertical', title: 'مهمة موعدها بعد محطة الخطة التي تخدمها', committeeCodes: [r.committee_code], date: day(r.due_date), items: [r.task, r.milestone] });
    const kids = await this.dbs.pool.query(`
      SELECT c.title AS child, p.title AS parent, c.planned_date, c.committee_code FROM milestones c JOIN milestones p ON p.id = c.parent_id WHERE c.planned_date > p.planned_date`);
    for (const r of kids.rows) out.push({ kind: 'vertical', title: 'محطة فرعية بعد موعد المحطة الأم', committeeCodes: [r.committee_code], date: day(r.planned_date), items: [r.child, r.parent] });
    return out.filter((c) => ctx.effective.isSecretariat || c.committeeCodes.some((code) => inCommittee(ctx, code)));
  }
}

function shape(m: any) {
  const planned = day(m.planned_date);
  const actual = m.actual_date ? day(m.actual_date) : null;
  return { id: m.id, committeeCode: m.committee_code, title: m.title, level: m.level, plannedDate: planned, actualDate: actual, decisionId: m.decision_id, parentId: m.parent_id, state: actual ? (actual <= planned ? 'done' : 'late') : planned < today() ? 'overdue' : 'open' };
}
