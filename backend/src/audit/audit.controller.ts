import { Controller, Get, Query } from '@nestjs/common';
import { desc, eq, lt, and, sql } from 'drizzle-orm';
import { Ctx, CurrentCtx, RequireSecretariat } from '../common/context';
import { DbService } from '../db/db';
import { auditLogs, members } from '../db/schema';
import { AuditService } from './audit.service';

@RequireSecretariat()
@Controller('api/audit')
export class AuditController {
  constructor(private readonly dbs: DbService, private readonly audit: AuditService) {}

  @Get()
  async list(@CurrentCtx() ctx: Ctx, @Query('before') before?: string, @Query('actor') actor?: string, @Query('action') action?: string) {
    const conds = [
      before ? lt(auditLogs.seq, Number(before)) : undefined,
      actor ? eq(auditLogs.actorId, actor) : undefined,
      action ? eq(auditLogs.actionType, action) : undefined,
    ].filter(Boolean) as ReturnType<typeof eq>[];
    const rows = await this.dbs.db
      .select({ a: auditLogs, name: members.fullNameAr, username: members.username })
      .from(auditLogs)
      .innerJoin(members, eq(members.id, auditLogs.actorId))
      .where(conds.length ? and(...conds) : undefined)
      .orderBy(desc(auditLogs.seq))
      .limit(100);
    await this.audit.log({ actorId: ctx.actor.id, action: 'audit.viewed', details: { before, actor, action }, ctx });
    return rows.map(({ a, name, username }) => ({
      seq: a.seq, id: a.id, at: a.createdAt, actorId: a.actorId, actorName: name, actorUsername: username,
      action: a.actionType, target: a.targetEntity, details: a.detailsJson,
    }));
  }

  /** Recomputes the hash chain; any edited or removed row breaks it. */
  @Get('verify')
  async verify() {
    const r = await this.dbs.pool.query(`
      WITH chain AS (
        SELECT seq, row_hash, prev_hash,
               LAG(row_hash) OVER (ORDER BY seq) AS expected_prev,
               encode(digest(prev_hash || '|' || seq::text || '|' || id::text || '|' || actor_id::text || '|' ||
                 action_type || '|' || COALESCE(target_entity, '') || '|' || details_json::text || '|' ||
                 extract(epoch FROM created_at)::text, 'sha256'), 'hex') AS recomputed
        FROM audit_logs)
      SELECT COUNT(*)::int AS total,
             COUNT(*) FILTER (WHERE recomputed <> row_hash OR prev_hash <> COALESCE(expected_prev, 'GENESIS'))::int AS broken
      FROM chain`);
    return { total: r.rows[0].total, broken: r.rows[0].broken, ok: r.rows[0].broken === 0 };
  }
}
