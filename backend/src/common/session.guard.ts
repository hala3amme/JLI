import {
  CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { and, eq, gt, isNull } from 'drizzle-orm';
import { FastifyRequest } from 'fastify';
import { config } from '../config';
import { DbService } from '../db/db';
import { members, sessions, viewAsSessions } from '../db/schema';
import { sha256 } from './crypto';
import {
  ALLOWED_STAGES, ALLOW_IN_VIEW_AS, ALLOW_PASSWORD_CHANGE, Ctx, IS_PUBLIC, REQUIRE,
} from './context';
import { PermissionsService } from './permissions.service';
import { AuditService } from '../audit/audit.service';

@Injectable()
export class SessionGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly dbs: DbService,
    private readonly perms: PermissionsService,
    private readonly audit: AuditService,
  ) {}

  async canActivate(ec: ExecutionContext): Promise<boolean> {
    const handlers = [ec.getHandler(), ec.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, handlers)) return true;

    const req = ec.switchToHttp().getRequest<FastifyRequest & { ctx?: Ctx }>();
    const token = (req.cookies as Record<string, string | undefined>)?.[config.cookieName];
    if (!token) throw new UnauthorizedException('يلزم تسجيل الدخول');

    const [row] = await this.dbs.db
      .select({ s: sessions, m: members })
      .from(sessions)
      .innerJoin(members, eq(members.id, sessions.memberId))
      .where(and(eq(sessions.tokenHash, sha256(token)), isNull(sessions.revokedAt), gt(sessions.expiresAt, new Date())));
    if (!row) throw new UnauthorizedException('انتهت الجلسة، سجّل الدخول من جديد');
    if (row.m.status !== 'active') throw new UnauthorizedException('هذا الحساب مجمّد');

    const stages = this.reflector.getAllAndOverride<Ctx['stage'][] | undefined>(ALLOWED_STAGES, handlers) ?? ['active'];
    if (!stages.includes(row.s.stage as Ctx['stage'])) throw new ForbiddenException('أكمل خطوات تسجيل الدخول أولاً');
    const allowPwd = this.reflector.getAllAndOverride<boolean>(ALLOW_PASSWORD_CHANGE, handlers);
    if (row.s.stage === 'active' && row.m.mustChangePassword && !allowPwd) {
      throw new ForbiddenException('يجب تغيير كلمة المرور المؤقتة أولاً');
    }

    const actual = await this.perms.accessFor(row.m.id);
    let effective = actual;
    let viewAs: Ctx['viewAs'] = null;
    if (row.s.viewAsId) {
      const [v] = await this.dbs.db.select().from(viewAsSessions).where(eq(viewAsSessions.id, row.s.viewAsId));
      if (v && !v.endedAt) {
        if (v.mode === 'user' && v.targetMemberId) {
          effective = await this.perms.accessFor(v.targetMemberId);
          const [t] = await this.dbs.db.select({ n: members.fullNameAr }).from(members).where(eq(members.id, v.targetMemberId));
          viewAs = { id: v.id, mode: 'user', targetMemberId: v.targetMemberId, targetRole: null, targetLabel: t?.n ?? '', startedAt: v.startedAt.toISOString() };
        } else {
          effective = this.perms.accessForRole(v.targetRole ?? 'member');
          viewAs = { id: v.id, mode: 'role', targetMemberId: null, targetRole: v.targetRole, targetLabel: v.targetRole ?? '', startedAt: v.startedAt.toISOString() };
        }
      }
    }

    const ctx: Ctx = {
      sessionId: row.s.id,
      stage: row.s.stage as Ctx['stage'],
      actor: {
        id: row.m.id,
        username: row.m.username,
        fullNameAr: row.m.fullNameAr,
        mustChangePassword: row.m.mustChangePassword,
        totpEnrolled: !!row.m.totpEnrolledAt,
      },
      actual,
      effective,
      viewAs,
      ip: req.ip,
    };
    req.ctx = ctx;

    // View As is strictly read-only, enforced here and not only in the screens.
    if (viewAs && !['GET', 'HEAD'].includes(req.method) && !this.reflector.getAllAndOverride<boolean>(ALLOW_IN_VIEW_AS, handlers)) {
      await this.audit.log({ actorId: ctx.actor.id, action: 'view_as.write_blocked', target: req.url, details: { method: req.method }, ctx });
      throw new ForbiddenException('وضع المعاينة للقراءة فقط: لا يمكن تنفيذ أي إجراء نيابةً عن عضو آخر');
    }

    const need = this.reflector.getAllAndOverride<{ secretariat?: boolean; permission?: number } | undefined>(REQUIRE, handlers);
    if (need?.secretariat && !effective.isSecretariat) throw new ForbiddenException('هذا الإجراء لأمانة السر فقط');
    if (need?.permission && !effective.permissions.includes(need.permission)) {
      throw new ForbiddenException('لا تملك الصلاحية المطلوبة');
    }
    return true;
  }
}
