import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { COMMITTEES } from '@jli/shared';
import { AuditService } from '../audit/audit.service';
import { needKey } from '../common/access';
import { Ctx } from '../common/context';
import { DbService } from '../db/db';
import { Quality, meetingQuality, recommendation, scenarios } from './quality';

/** Shadow governance (spec 5.5, agent 6): anonymous meeting-quality indicators, visible to the Secretariat only. */
@Injectable()
export class ShadowService {
  constructor(private readonly dbs: DbService, private readonly audit: AuditService) {}

  private guard(ctx: Ctx) {
    needKey(ctx, 10);
    if (!ctx.effective.isSecretariat) throw new ForbiddenException('شاشة حكومة الظل لأمانة السر فقط');
  }

  /** Scores every approved minute that has none yet, from its locked transcript. */
  async refresh() {
    const todo = await this.dbs.pool.query(`
      SELECT p.id, p.entity_code, p.purified_transcript FROM meeting_minutes_pipeline p
       WHERE p.approval_status = 'locked_published' AND p.purified_transcript IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM meeting_quality_scores q WHERE q.pipeline_id = p.id)`);
    for (const p of todo.rows) {
      const q: Quality = meetingQuality(p.purified_transcript);
      await this.dbs.pool.query(
        'INSERT INTO meeting_quality_scores (pipeline_id, committee_code, sentences, decision_sentences, task_sentences, dispersion, resolution) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING',
        [p.id, p.entity_code, q.sentences, q.decisionSentences, q.taskSentences, q.dispersion, q.resolution]);
    }
    return todo.rowCount ?? 0;
  }

  async overview(ctx: Ctx) {
    this.guard(ctx);
    await this.refresh();
    const r = await this.dbs.pool.query(`
      SELECT q.*, m.title, m.meeting_date FROM meeting_quality_scores q
        JOIN meeting_minutes_pipeline p ON p.id = q.pipeline_id JOIN meetings m ON m.meeting_ref = p.meeting_ref
       ORDER BY m.meeting_date, q.computed_at`);
    await this.audit.log({ actorId: ctx.actor.id, action: 'shadow.viewed', ctx });
    return COMMITTEES.map((c) => {
      const rows = r.rows.filter((x) => x.committee_code === c.code);
      const history = rows.slice(-5).map((x) => Number(x.resolution));
      return {
        committeeCode: c.code,
        meetings: rows.map((x) => ({ pipelineId: x.pipeline_id, title: x.title, date: String(x.meeting_date).slice(0, 10), sentences: x.sentences, dispersion: Number(x.dispersion), resolution: Number(x.resolution) })),
        scenarios: scenarios(history),
      };
    });
  }

  async inspire(ctx: Ctx, committee: string) {
    this.guard(ctx);
    const c = COMMITTEES.find((x) => x.code === committee);
    if (!c) throw new NotFoundException('اللجنة غير موجودة');
    const r = await this.dbs.pool.query(`SELECT q.resolution FROM meeting_quality_scores q JOIN meeting_minutes_pipeline p ON p.id = q.pipeline_id JOIN meetings m ON m.meeting_ref = p.meeting_ref WHERE q.committee_code = $1 ORDER BY m.meeting_date, q.computed_at`, [committee]);
    const history = r.rows.slice(-5).map((x) => Number(x.resolution));
    const sc = scenarios(history);
    if (!sc) throw new NotFoundException('لا توجد اجتماعات معتمدة لهذه اللجنة بعد');
    return { committeeCode: committee, text: recommendation(c.nameAr, history[history.length - 1], sc) };
  }
}
