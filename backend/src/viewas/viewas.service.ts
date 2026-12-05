import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { COMMITTEE_ROLES } from '@jli/shared';
import { AuditService } from '../audit/audit.service';
import { Ctx } from '../common/context';
import { DbService } from '../db/db';
import { members, sessions, viewAsSessions } from '../db/schema';

@Injectable()
export class ViewAsService {
  constructor(private readonly dbs: DbService, private readonly audit: AuditService) {}

  async start(ctx: Ctx, input: { mode: 'role' | 'user'; targetMemberId?: string; targetRole?: string; reason?: string }) {
    if (!ctx.actual.isSecretariat) throw new BadRequestException('المعاينة لأمانة السر فقط');
    if (ctx.viewAs) throw new BadRequestException('أنهِ المعاينة الحالية أولاً');
    if (input.mode === 'user') {
      if (!input.targetMemberId) throw new BadRequestException('اختر العضو المراد معاينته');
      if (input.targetMemberId === ctx.actor.id) throw new BadRequestException('لا حاجة لمعاينة حسابك');
      const [t] = await this.dbs.db.select({ id: members.id }).from(members).where(eq(members.id, input.targetMemberId));
      if (!t) throw new NotFoundException('العضو غير موجود');
    } else if (!COMMITTEE_ROLES.some((r) => r.code === input.targetRole)) {
      throw new BadRequestException('اختر دوراً وظيفياً صحيحاً');
    }
    return this.dbs.tx(async (tx) => {
      const [v] = await tx
        .insert(viewAsSessions)
        .values({
          secretariatMemberId: ctx.actor.id,
          mode: input.mode,
          targetMemberId: input.mode === 'user' ? input.targetMemberId : null,
          targetRole: input.mode === 'role' ? input.targetRole : null,
          reason: input.reason ?? null,
        })
        .returning();
      await tx.update(sessions).set({ viewAsId: v.id }).where(eq(sessions.id, ctx.sessionId));
      await this.audit.log({ actorId: ctx.actor.id, action: 'view_as.started', target: v.targetMemberId ? `member:${v.targetMemberId}` : `role:${v.targetRole}`, details: { viewAsSessionId: v.id, mode: v.mode, reason: input.reason ?? null }, ctx }, tx);
      return { id: v.id };
    });
  }

  async stop(ctx: Ctx) {
    if (!ctx.viewAs) return { ok: true };
    const started = new Date(ctx.viewAs.startedAt).getTime();
    await this.dbs.tx(async (tx) => {
      await tx.update(viewAsSessions).set({ endedAt: new Date() }).where(eq(viewAsSessions.id, ctx.viewAs!.id));
      await tx.update(sessions).set({ viewAsId: null }).where(eq(sessions.id, ctx.sessionId));
      await this.audit.log({ actorId: ctx.actor.id, action: 'view_as.ended', details: { viewAsSessionId: ctx.viewAs!.id, durationSeconds: Math.round((Date.now() - started) / 1000) } }, tx);
    });
    return { ok: true };
  }

  async history() {
    return this.dbs.db.select().from(viewAsSessions).orderBy(desc(viewAsSessions.startedAt)).limit(100);
  }
}
