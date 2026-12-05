import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { COMMITTEES } from '@jli/shared';
import { AuditService } from '../audit/audit.service';
import { needKey } from '../common/access';
import { Ctx } from '../common/context';
import { DbService } from '../db/db';

type SourceType = 'minute' | 'decision' | 'task' | 'milestone' | 'joint';
export interface Source { type: SourceType; id: string }
export interface Metric { key: string; label: string; value: number | null; unit?: string; sources: Source[] }
interface Correction { id: string; correctsReportId: string; errorDetails: string; previousText: string; amendedText: string; causes: string; responsible: string; prevention: string }

const day = (d: unknown) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10));

/** The three reports (spec 5.5). Every number carries the records it was counted from, so it can be clicked through. */
@Injectable()
export class ReportsService {
  constructor(private readonly dbs: DbService, private readonly audit: AuditService) {}

  private guard(ctx: Ctx) {
    needKey(ctx, 9);
    if (!ctx.effective.isSecretariat && !ctx.effective.memberships.some((m) => ['coordinator', 'deputy_coordinator'].includes(m.role))) {
      throw new ForbiddenException('التقارير لأمانة السر والمنسقين');
    }
  }
  private secretariat(ctx: Ctx) {
    needKey(ctx, 4);
    if (!ctx.effective.isSecretariat) throw new ForbiddenException('هذا الإجراء لأمانة السر فقط');
  }

  async generate(ctx: Ctx, i: { type: 'weekly' | 'biweekly' | 'monthly'; periodStart: string; periodEnd: string; includeShadow: boolean }) {
    this.guard(ctx);
    if (i.periodEnd < i.periodStart) throw new BadRequestException('نهاية الفترة قبل بدايتها');
    if (i.includeShadow) {
      if (i.type === 'monthly') throw new BadRequestException('التقرير الشهري للهيئة العامة لا يتضمن ملحق حكومة الظل');
      needKey(ctx, 10);
      if (!ctx.effective.isSecretariat) throw new ForbiddenException('ملحق حكومة الظل لأمانة السر فقط');
    }
    const content = await this.build(i.periodStart, i.periodEnd, i.type, i.includeShadow);
    return this.dbs.withClient(async (c) => {
      const r = await c.query('INSERT INTO reports (type, period_start, period_end, include_shadow, content_json, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id', [i.type, i.periodStart, i.periodEnd, i.includeShadow, JSON.stringify(content), ctx.actor.id]);
      await this.audit.logRaw(c, { actorId: ctx.actor.id, action: 'report.generated', target: `report:${r.rows[0].id}`, details: i, ctx });
      return { id: r.rows[0].id as string };
    });
  }

  private async build(start: string, end: string, type: string, shadow: boolean) {
    const q = (sql: string, p: unknown[] = []) => this.dbs.pool.query(sql, [start, end, ...p]).then((r) => r.rows);
    const committees = [];
    for (const c of COMMITTEES) {
      const minutes = await q(`SELECT v.pipeline_id AS id FROM minute_versions v JOIN meeting_minutes_pipeline p ON p.id = v.pipeline_id WHERE p.entity_code = $3 AND v.locked_at::date BETWEEN $1 AND $2`, [c.code]);
      const decisions = await q(`SELECT id, status FROM decisions WHERE committee_code = $3 AND superseded_at IS NULL AND created_at::date BETWEEN $1 AND $2`, [c.code]);
      const closed = await q(`SELECT id FROM tasks WHERE committee_code = $3 AND closed_at::date BETWEEN $1 AND $2`, [c.code]);
      const overdue = await q(`SELECT id FROM tasks WHERE committee_code = $3 AND status <> 'closed' AND due_date < $2 AND $1::date <= $2::date`, [c.code]);
      const joint = await q(`SELECT id FROM joint_meeting_requests WHERE (host_committee = $3 OR partner_committee = $3) AND status = 'confirmed' AND proposed_at::date BETWEEN $1 AND $2`, [c.code]);
      const planned = await q(`SELECT id, actual_date, planned_date FROM milestones WHERE committee_code = $3 AND planned_date BETWEEN $1 AND $2`, [c.code]);
      const approved = await q(`SELECT d.id, EXISTS (SELECT 1 FROM tasks t WHERE t.decision_id = d.id) AS has_tasks, NOT EXISTS (SELECT 1 FROM tasks t WHERE t.decision_id = d.id AND t.status <> 'closed') AS all_closed FROM decisions d WHERE d.committee_code = $3 AND d.status = 'approved' AND d.superseded_at IS NULL AND d.created_at::date <= $2 AND $1::date <= $2::date`, [c.code]);
      const delivered = approved.filter((d) => d.has_tasks && d.all_closed);
      const byStatus = (s: string) => decisions.filter((d) => d.status === s);
      const metric = (key: string, label: string, rows: { id: string }[], t: SourceType, unit?: string): Metric => ({ key: `${key}:${c.code}`, label, value: rows.length, unit, sources: rows.map((r) => ({ type: t, id: r.id })) });
      const metrics: Metric[] = [
        metric('minutes', 'محاضر معتمدة', minutes, 'minute'),
        metric('decisions_approved', 'قرارات معتمدة', byStatus('approved'), 'decision'),
        metric('decisions_deferred', 'قرارات مؤجّلة', byStatus('deferred'), 'decision'),
        metric('decisions_rejected', 'قرارات مرفوضة', byStatus('rejected'), 'decision'),
        metric('decisions_withdrawn', 'قرارات مسحوبة', byStatus('withdrawn'), 'decision'),
        metric('tasks_closed', 'مهام أُغلقت', closed, 'task'),
        metric('tasks_overdue', 'مهام متأخرة', overdue, 'task'),
        metric('joint', 'اجتماعات مشتركة مؤكدة', joint, 'joint'),
        metric('milestones_planned', 'محطات مخططة', planned, 'milestone'),
        metric('milestones_late', 'محطات متأخرة عن الخطة', planned.filter((m) => m.actual_date ? day(m.actual_date) > day(m.planned_date) : day(m.planned_date) < new Date().toISOString().slice(0, 10)), 'milestone'),
        { key: `say_do:${c.code}`, label: 'نسبة الالتزام (Say-Do)', unit: '%', value: approved.length ? Math.round((delivered.length / approved.length) * 1000) / 10 : null, sources: approved.map((d) => ({ type: 'decision' as const, id: d.id })) },
      ];
      committees.push({ code: c.code, name: c.nameAr, suspended: c.suspended, metrics });
    }
    const corrections = type === 'monthly' ? await this.pendingCorrections() : [];
    const content: Record<string, unknown> = { period: { start, end }, committees, corrections };
    if (shadow) content.shadow = await this.shadowAppendix(start, end);
    return content;
  }

  private async shadowAppendix(start: string, end: string) {
    const r = await this.dbs.pool.query(`
      SELECT q.committee_code, COUNT(*)::int AS meetings, ROUND(AVG(q.resolution), 1) AS resolution, ROUND(AVG(q.dispersion), 1) AS dispersion
        FROM meeting_quality_scores q JOIN meeting_minutes_pipeline p ON p.id = q.pipeline_id JOIN meetings m ON m.meeting_ref = p.meeting_ref
       WHERE m.meeting_date BETWEEN $1 AND $2 GROUP BY q.committee_code ORDER BY q.committee_code`, [start, end]);
    return r.rows.map((x) => ({ committeeCode: x.committee_code, meetings: x.meetings, resolution: Number(x.resolution), dispersion: Number(x.dispersion) }));
  }

  private async pendingCorrections(): Promise<Correction[]> {
    const r = await this.dbs.pool.query('SELECT * FROM report_corrections WHERE included_in_report_id IS NULL ORDER BY created_at');
    return r.rows.map((c) => ({ id: c.id, correctsReportId: c.corrects_report_id, errorDetails: c.error_details, previousText: c.previous_text, amendedText: c.amended_text, causes: c.causes, responsible: c.responsible, prevention: c.prevention }));
  }

  async list(ctx: Ctx) {
    this.guard(ctx);
    const r = await this.dbs.pool.query('SELECT id, type, period_start, period_end, status, include_shadow, published_at, created_at FROM reports ORDER BY created_at DESC');
    return r.rows.map((x) => ({ id: x.id, type: x.type, periodStart: day(x.period_start), periodEnd: day(x.period_end), status: x.status, includeShadow: x.include_shadow, publishedAt: x.published_at }));
  }

  async view(ctx: Ctx, id: string) {
    this.guard(ctx);
    const r = await this.dbs.pool.query('SELECT * FROM reports WHERE id = $1', [id]);
    if (!r.rowCount) throw new NotFoundException('التقرير غير موجود');
    const x = r.rows[0];
    if (x.include_shadow && !ctx.effective.isSecretariat) throw new ForbiddenException('هذا التقرير يتضمن ملحق حكومة الظل');
    const corr = await this.dbs.pool.query('SELECT id, created_at FROM report_corrections WHERE corrects_report_id = $1', [id]);
    return { id: x.id, type: x.type, periodStart: day(x.period_start), periodEnd: day(x.period_end), status: x.status, includeShadow: x.include_shadow, publishedAt: x.published_at, content: x.content_json, corrections: corr.rows.length };
  }

  /** Click-through (spec 5.5): the actual records behind one number. */
  async drill(ctx: Ctx, id: string, metricKey: string) {
    const rep = await this.view(ctx, id);
    const metric = (rep.content.committees as { metrics: Metric[] }[]).flatMap((c) => c.metrics).find((m) => m.key === metricKey);
    if (!metric) throw new NotFoundException('الرقم غير موجود في التقرير');
    const ids = metric.sources.map((s) => s.id);
    const type = metric.sources[0]?.type;
    if (!type) return { metric: metricKey, label: metric.label, value: metric.value, records: [] };
    const sql: Record<SourceType, string> = {
      minute: `SELECT p.id, m.title, p.version_number AS detail FROM meeting_minutes_pipeline p JOIN meetings m ON m.meeting_ref = p.meeting_ref WHERE p.id = ANY($1)`,
      decision: `SELECT id, text AS title, status AS detail FROM decisions WHERE id = ANY($1)`,
      task: `SELECT t.id, t.title, COALESCE(u.full_name_ar, '') AS detail FROM tasks t JOIN members u ON u.id = t.owner_id WHERE t.id = ANY($1)`,
      milestone: `SELECT id, title, planned_date::text AS detail FROM milestones WHERE id = ANY($1)`,
      joint: `SELECT id, title, proposed_at::text AS detail FROM joint_meeting_requests WHERE id = ANY($1)`,
    };
    const rows = await this.dbs.pool.query(sql[type], [ids]);
    return { metric: metricKey, label: metric.label, value: metric.value, records: rows.rows.map((r) => ({ type, id: r.id, title: r.title, detail: r.detail })) };
  }

  async publish(ctx: Ctx, id: string) {
    this.secretariat(ctx);
    const r = await this.dbs.pool.query('SELECT status, type FROM reports WHERE id = $1', [id]);
    if (!r.rowCount) throw new NotFoundException('التقرير غير موجود');
    if (r.rows[0].status === 'published') throw new ConflictException('التقرير منشور ومقفل');
    await this.dbs.withClient(async (c) => {
      // corrections that were written into this report's text are now carried by it
      if (r.rows[0].type === 'monthly') {
        const ids = (await c.query(`SELECT jsonb_array_elements(content_json->'corrections')->>'id' AS cid FROM reports WHERE id = $1`, [id])).rows.map((x) => x.cid);
        if (ids.length) await c.query('UPDATE report_corrections SET included_in_report_id = $1 WHERE id = ANY($2::uuid[])', [id, ids]);
      }
      await c.query(`UPDATE reports SET status = 'published', published_at = NOW() WHERE id = $1`, [id]);
      await this.audit.logRaw(c, { actorId: ctx.actor.id, action: 'report.published', target: `report:${id}`, ctx });
    });
    return { ok: true };
  }

  /** The corrections clause: a mistake in a published report is fixed by a later report, never by editing it. */
  async addCorrection(ctx: Ctx, reportId: string, c: Omit<Correction, 'id' | 'correctsReportId'>) {
    this.secretariat(ctx);
    const r = await this.dbs.pool.query('SELECT status, type FROM reports WHERE id = $1', [reportId]);
    if (!r.rowCount) throw new NotFoundException('التقرير غير موجود');
    if (r.rows[0].status !== 'published') throw new ConflictException('يُصحَّح التقرير المنشور فقط، أما المسودة فتُعدَّل أو تُولَّد من جديد');
    if (r.rows[0].type !== 'monthly') throw new BadRequestException('بند الاستدراك للتقرير الشهري للهيئة العامة');
    return this.dbs.withClient(async (cl) => {
      const x = await cl.query('INSERT INTO report_corrections (corrects_report_id, error_details, previous_text, amended_text, causes, responsible, prevention, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id',
        [reportId, c.errorDetails, c.previousText, c.amendedText, c.causes, c.responsible, c.prevention, ctx.actor.id]);
      await this.audit.logRaw(cl, { actorId: ctx.actor.id, action: 'report.correction_added', target: `report:${reportId}`, ctx });
      return { id: x.rows[0].id as string };
    });
  }

  async corrections(ctx: Ctx, reportId?: string) {
    this.guard(ctx);
    const r = await this.dbs.pool.query('SELECT * FROM report_corrections WHERE ($1::uuid IS NULL OR corrects_report_id = $1) ORDER BY created_at', [reportId ?? null]);
    return r.rows.map((c) => ({ id: c.id, correctsReportId: c.corrects_report_id, errorDetails: c.error_details, previousText: c.previous_text, amendedText: c.amended_text, causes: c.causes, responsible: c.responsible, prevention: c.prevention, includedInReportId: c.included_in_report_id }));
  }
}
