import { Injectable } from '@nestjs/common';
import { Db, DbService } from '../db/db';
import { auditLogs, members } from '../db/schema';
import { eq } from 'drizzle-orm';
import { Ctx } from '../common/context';

export interface AuditEntry {
  actorId: string;
  action: string;
  target?: string;
  details?: Record<string, unknown>;
  ctx?: Ctx | null;
}

@Injectable()
export class AuditService {
  private systemId: string | null = null;
  constructor(private readonly dbs: DbService) {}

  async systemActorId(): Promise<string> {
    if (!this.systemId) {
      const [row] = await this.dbs.db.select({ id: members.id }).from(members).where(eq(members.username, 'system'));
      this.systemId = row.id;
    }
    return this.systemId;
  }

  /** Same as `log`, for code that runs raw SQL on a pg client inside its own transaction. */
  async logRaw(q: { query: (sql: string, params: unknown[]) => Promise<unknown> }, entry: AuditEntry) {
    const details: Record<string, unknown> = { ...(entry.details ?? {}) };
    if (entry.ctx?.viewAs) details.viewAsSessionId = entry.ctx.viewAs.id;
    if (entry.ctx?.ip) details.ip = entry.ctx.ip;
    await q.query(
      'INSERT INTO audit_logs (actor_id, action_type, target_entity, details_json) VALUES ($1,$2,$3,$4)',
      [entry.actorId, entry.action, entry.target ? entry.target.slice(0, 60) : null, JSON.stringify(details)],
    );
  }

  /** Pass the open transaction so the fingerprint commits or rolls back with the action itself. */
  async log(entry: AuditEntry, tx?: Db) {
    const details: Record<string, unknown> = { ...(entry.details ?? {}) };
    if (entry.ctx?.viewAs) details.viewAsSessionId = entry.ctx.viewAs.id;
    if (entry.ctx?.ip) details.ip = entry.ctx.ip;
    await (tx ?? this.dbs.db).insert(auditLogs).values({
      actorId: entry.actorId,
      actionType: entry.action,
      targetEntity: entry.target ? entry.target.slice(0, 60) : null, // column is VARCHAR(60)
      detailsJson: details,
    });
  }
}
