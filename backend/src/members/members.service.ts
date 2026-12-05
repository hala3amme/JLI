import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { CreateMemberInput, PermissionGrantInput, SECRETARIAT_COMMITTEE, SECRETARIAT_ONLY_KEYS } from '@jli/shared';
import { AuditService } from '../audit/audit.service';
import { Ctx } from '../common/context';
import { hashPassword } from '../common/crypto';
import { Db, DbService } from '../db/db';
import {
  committeeMemberships, memberPermissions, members, permissionReviews, recoveryCodes, sessions,
} from '../db/schema';

const INTERVAL_DAYS = { '2w': 14, '1m': 30, '3m': 91, '6m': 182 } as const;

@Injectable()
export class MembersService {
  constructor(private readonly dbs: DbService, private readonly audit: AuditService) {}

  async list() {
    const rows = await this.dbs.db.select().from(members).where(sql`${members.username} <> 'system'`).orderBy(members.createdAt);
    const ms = await this.dbs.db.select().from(committeeMemberships);
    return rows.map((m) => ({
      id: m.id,
      username: m.username,
      fullNameAr: m.fullNameAr,
      status: m.status,
      totpEnrolled: !!m.totpEnrolledAt,
      mustChangePassword: m.mustChangePassword,
      frozenReason: m.frozenReason,
      memberships: ms.filter((x) => x.memberId === m.id).map((x) => ({ committeeCode: x.committeeCode, role: x.role })),
    }));
  }

  async get(id: string) {
    const [m] = await this.dbs.db.select().from(members).where(eq(members.id, id));
    if (!m || m.username === 'system') throw new NotFoundException('العضو غير موجود');
    const ms = await this.dbs.db.select().from(committeeMemberships).where(eq(committeeMemberships.memberId, id));
    const perms = await this.dbs.db.select().from(memberPermissions).where(eq(memberPermissions.memberId, id));
    return {
      id: m.id,
      username: m.username,
      fullNameAr: m.fullNameAr,
      status: m.status,
      totpEnrolled: !!m.totpEnrolledAt,
      frozenReason: m.frozenReason,
      memberships: ms.map((x) => ({ committeeCode: x.committeeCode, role: x.role })),
      permissions: perms.map((p) => ({
        permissionKey: p.permissionKey,
        isEnabled: p.isEnabled,
        durationMode: p.durationMode,
        expiresAt: p.expiresAt,
        reviewInterval: p.reviewInterval,
      })),
    };
  }

  async create(ctx: Ctx, input: CreateMemberInput) {
    const [exists] = await this.dbs.db.select({ id: members.id }).from(members).where(eq(members.username, input.username));
    if (exists) throw new ConflictException('اسم المستخدم مستخدم مسبقاً');
    const isSecretariatMember = input.memberships.some(
      (m) => m.committeeCode === SECRETARIAT_COMMITTEE && ['secretary', 'secretary_assistant'].includes(m.role),
    );
    this.validateGrants(input.permissions, isSecretariatMember);
    const passwordHash = await hashPassword(input.initialPassword);
    return this.dbs.tx(async (tx) => {
      const [m] = await tx
        .insert(members)
        .values({ username: input.username, fullNameAr: input.fullNameAr, passwordHash, createdBy: ctx.actor.id })
        .returning({ id: members.id });
      await tx.insert(committeeMemberships).values(input.memberships.map((x) => ({ memberId: m.id, committeeCode: x.committeeCode, role: x.role })));
      await this.writeGrants(tx, ctx, m.id, input.permissions);
      await this.audit.log(
        {
          actorId: ctx.actor.id,
          action: 'member.created',
          target: `member:${m.id}`,
          details: { username: input.username, memberships: input.memberships, permissionKeys: input.permissions.filter((p) => p.isEnabled).map((p) => p.permissionKey) },
          ctx,
        },
        tx,
      );
      return { id: m.id };
    });
  }

  async setPermissions(ctx: Ctx, memberId: string, grants: PermissionGrantInput[]) {
    const target = await this.get(memberId);
    const isSecretariatMember = target.memberships.some(
      (m) => m.committeeCode === SECRETARIAT_COMMITTEE && ['secretary', 'secretary_assistant'].includes(m.role),
    );
    this.validateGrants(grants, isSecretariatMember);
    return this.dbs.tx(async (tx) => {
      const before = target.permissions.filter((p) => p.isEnabled).map((p) => p.permissionKey);
      await this.writeGrants(tx, ctx, memberId, grants);
      const after = grants.filter((p) => p.isEnabled).map((p) => p.permissionKey);
      await this.audit.log(
        {
          actorId: ctx.actor.id,
          action: 'member.permissions_changed',
          target: `member:${memberId}`,
          details: {
            before, after,
            added: after.filter((k) => !before.includes(k)),
            removed: before.filter((k) => !after.includes(k)),
            temporary: grants.filter((g) => g.isEnabled && g.durationMode === 'temporary').map((g) => ({ key: g.permissionKey, expiresAt: g.expiresAt })),
          },
          ctx,
        },
        tx,
      );
      return { ok: true };
    });
  }

  async freeze(ctx: Ctx, memberId: string, reason: string, handedOverTo?: string | null) {
    if (memberId === ctx.actor.id) throw new BadRequestException('لا يمكنك تجميد حسابك');
    const target = await this.get(memberId);
    if (target.status === 'frozen') throw new BadRequestException('الحساب مجمّد مسبقاً');
    await this.dbs.tx(async (tx) => {
      await tx
        .update(members)
        .set({ status: 'frozen', frozenAt: new Date(), frozenReason: reason, handedOverTo: handedOverTo ?? null })
        .where(eq(members.id, memberId));
      await tx.update(sessions).set({ revokedAt: new Date() }).where(and(eq(sessions.memberId, memberId), isNull(sessions.revokedAt)));
      await this.audit.log({ actorId: ctx.actor.id, action: 'member.frozen', target: `member:${memberId}`, details: { reason, handedOverTo: handedOverTo ?? null }, ctx }, tx);
    });
    return { ok: true };
  }

  async unfreeze(ctx: Ctx, memberId: string) {
    await this.get(memberId);
    await this.dbs.tx(async (tx) => {
      await tx.update(members).set({ status: 'active', frozenAt: null, frozenReason: null, handedOverTo: null }).where(eq(members.id, memberId));
      await this.audit.log({ actorId: ctx.actor.id, action: 'member.unfrozen', target: `member:${memberId}`, ctx }, tx);
    });
    return { ok: true };
  }

  /** Lost authenticator: the member must enrol again on next login (plan open question 6). */
  async reset2fa(ctx: Ctx, memberId: string) {
    if (memberId === ctx.actor.id) throw new BadRequestException('لا يمكنك إعادة ضبط المصادقة لحسابك، اطلب ذلك من عضو آخر في أمانة السر');
    await this.get(memberId);
    await this.dbs.tx(async (tx) => {
      await tx.update(members).set({ totpSecretEnc: null, totpEnrolledAt: null }).where(eq(members.id, memberId));
      await tx.delete(recoveryCodes).where(eq(recoveryCodes.memberId, memberId));
      await tx.update(sessions).set({ revokedAt: new Date() }).where(and(eq(sessions.memberId, memberId), isNull(sessions.revokedAt)));
      await this.audit.log({ actorId: ctx.actor.id, action: 'member.2fa_reset', target: `member:${memberId}`, ctx }, tx);
    });
    return { ok: true };
  }

  /** Grants whose review interval has elapsed since their last update or review. */
  async dueReviews() {
    const rows = await this.dbs.db
      .select({ p: memberPermissions, m: members })
      .from(memberPermissions)
      .innerJoin(members, eq(members.id, memberPermissions.memberId))
      .where(eq(memberPermissions.isEnabled, true));
    const reviews = await this.dbs.db.select().from(permissionReviews);
    const now = Date.now();
    return rows
      .map(({ p, m }) => {
        const last = Math.max(
          p.updatedAt?.getTime() ?? 0,
          ...reviews.filter((r) => r.memberPermissionId === p.id).map((r) => r.reviewedAt.getTime()),
        );
        const days = INTERVAL_DAYS[(p.reviewInterval ?? '1m') as keyof typeof INTERVAL_DAYS];
        const dueAt = new Date(last + days * 86_400_000);
        return { permissionId: p.id, memberId: m.id, memberName: m.fullNameAr, permissionKey: p.permissionKey, dueAt, overdue: dueAt.getTime() < now };
      })
      .filter((r) => r.overdue)
      .sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime());
  }

  async review(ctx: Ctx, permissionId: string, outcome: 'keep' | 'revoke') {
    const [p] = await this.dbs.db.select().from(memberPermissions).where(eq(memberPermissions.id, permissionId));
    if (!p) throw new NotFoundException('الصلاحية غير موجودة');
    await this.dbs.tx(async (tx) => {
      await tx.insert(permissionReviews).values({ memberPermissionId: p.id, reviewedBy: ctx.actor.id, outcome });
      if (outcome === 'revoke') {
        await tx.update(memberPermissions).set({ isEnabled: false, updatedAt: new Date() }).where(eq(memberPermissions.id, p.id));
      }
      await this.audit.log({ actorId: ctx.actor.id, action: 'permission.reviewed', target: `member:${p.memberId}`, details: { permissionKey: p.permissionKey, outcome }, ctx }, tx);
    });
    return { ok: true };
  }

  private validateGrants(grants: PermissionGrantInput[], isSecretariatMember: boolean) {
    const seen = new Set<number>();
    for (const g of grants) {
      if (seen.has(g.permissionKey)) throw new BadRequestException(`المفتاح ${g.permissionKey} مكرر`);
      seen.add(g.permissionKey);
      if (g.isEnabled && g.durationMode === 'temporary' && !g.expiresAt) {
        throw new BadRequestException(`المفتاح ${g.permissionKey}: الصلاحية المؤقتة تحتاج تاريخ انتهاء`);
      }
      if (g.isEnabled && (SECRETARIAT_ONLY_KEYS as number[]).includes(g.permissionKey) && !isSecretariatMember) {
        throw new BadRequestException(`المفتاح ${g.permissionKey} لأمانة السر حصراً`);
      }
    }
  }

  private async writeGrants(tx: Db, ctx: Ctx, memberId: string, grants: PermissionGrantInput[]) {
    for (const g of grants) {
      await tx
        .insert(memberPermissions)
        .values({
          memberId,
          permissionKey: g.permissionKey,
          isEnabled: g.isEnabled,
          durationMode: g.durationMode,
          expiresAt: g.durationMode === 'temporary' && g.expiresAt ? new Date(g.expiresAt) : null,
          grantedBy: ctx.actor.id,
          reviewInterval: g.reviewInterval,
        })
        .onConflictDoUpdate({
          target: [memberPermissions.memberId, memberPermissions.permissionKey],
          set: {
            isEnabled: g.isEnabled,
            durationMode: g.durationMode,
            expiresAt: g.durationMode === 'temporary' && g.expiresAt ? new Date(g.expiresAt) : null,
            grantedBy: ctx.actor.id,
            reviewInterval: g.reviewInterval,
            updatedAt: new Date(),
          },
        });
    }
    // keys missing from the payload are turned off, never deleted (history stays)
    const sent = grants.map((g) => g.permissionKey);
    const unsent = sent.length ? sql`${memberPermissions.permissionKey} NOT IN (${sql.join(sent.map((k) => sql`${k}`), sql`, `)})` : sql`TRUE`;
    await tx.update(memberPermissions).set({ isEnabled: false, updatedAt: new Date() }).where(and(eq(memberPermissions.memberId, memberId), unsent));
  }
}
