import { BadRequestException, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { and, eq, isNull } from 'drizzle-orm';
import { generateSecret, generateURI, verify } from 'otplib';
import * as QRCode from 'qrcode';
import { AuditService } from '../audit/audit.service';
import { Ctx } from '../common/context';
import {
  decrypt, encrypt, generateRecoveryCodes, hashPassword, randomToken, sha256, verifyPassword,
} from '../common/crypto';
import { PermissionsService } from '../common/permissions.service';
import { config } from '../config';
import { DbService } from '../db/db';
import { members, recoveryCodes, sessions } from '../db/schema';

const MAX_FAILS = 5;
const LOCK_MINUTES = 15;

@Injectable()
export class AuthService {
  constructor(
    private readonly dbs: DbService,
    private readonly audit: AuditService,
    private readonly perms: PermissionsService,
  ) {}

  /** Step 1: username + password. Returns a session token that is not yet fully signed in. */
  async login(username: string, password: string, ip: string, userAgent: string) {
    const [m] = await this.dbs.db.select().from(members).where(eq(members.username, username));
    const generic = new UnauthorizedException('اسم المستخدم أو كلمة المرور غير صحيحة');
    if (!m || m.username === 'system') {
      await this.audit.log({ actorId: await this.audit.systemActorId(), action: 'auth.login_failed', details: { username, reason: 'unknown_user', ip } });
      throw generic;
    }
    if (m.status !== 'active') {
      await this.audit.log({ actorId: m.id, action: 'auth.login_failed', details: { reason: 'frozen', ip } });
      throw new UnauthorizedException('هذا الحساب مجمّد، راجع أمانة السر');
    }
    if (m.lockedUntil && m.lockedUntil > new Date()) {
      await this.audit.log({ actorId: m.id, action: 'auth.login_failed', details: { reason: 'locked', ip } });
      throw new ForbiddenException('تم قفل الحساب مؤقتاً بسبب محاولات فاشلة، حاول لاحقاً');
    }
    if (!(await verifyPassword(m.passwordHash, password))) {
      const fails = m.failedLogins + 1;
      const lock = fails >= MAX_FAILS ? new Date(Date.now() + LOCK_MINUTES * 60_000) : null;
      await this.dbs.db.update(members).set({ failedLogins: lock ? 0 : fails, lockedUntil: lock }).where(eq(members.id, m.id));
      await this.audit.log({ actorId: m.id, action: 'auth.login_failed', details: { reason: 'bad_password', fails, locked: !!lock, ip } });
      throw generic;
    }
    await this.dbs.db.update(members).set({ failedLogins: 0, lockedUntil: null }).where(eq(members.id, m.id));
    const stage = m.totpEnrolledAt ? 'password_ok' : 'enroll_2fa';
    const token = randomToken();
    await this.dbs.db.insert(sessions).values({
      memberId: m.id,
      tokenHash: sha256(token),
      stage,
      ip,
      userAgent,
      // The pre-2FA stage is short-lived; it is extended to the full session once 2FA passes.
      expiresAt: new Date(Date.now() + 15 * 60_000),
    });
    await this.audit.log({ actorId: m.id, action: 'auth.password_ok', details: { stage, ip } });
    return { token, stage, mustChangePassword: m.mustChangePassword };
  }

  private async activate(ctx: Ctx, tx = this.dbs.db) {
    await tx
      .update(sessions)
      .set({ stage: 'active', expiresAt: new Date(Date.now() + config.sessionHours * 3_600_000) })
      .where(eq(sessions.id, ctx.sessionId));
  }

  async startEnrollment(ctx: Ctx) {
    if (ctx.actor.totpEnrolled) throw new BadRequestException('المصادقة الثنائية مفعّلة مسبقاً');
    const secret = generateSecret();
    await this.dbs.db.update(members).set({ totpSecretEnc: encrypt(secret) }).where(eq(members.id, ctx.actor.id));
    const uri = generateURI({ issuer: 'JLI', label: ctx.actor.username, secret });
    return { otpauthUri: uri, qrDataUrl: await QRCode.toDataURL(uri, { margin: 1, width: 240 }), manualKey: secret };
  }

  async confirmEnrollment(ctx: Ctx, code: string) {
    const [m] = await this.dbs.db.select().from(members).where(eq(members.id, ctx.actor.id));
    if (!m.totpSecretEnc) throw new BadRequestException('ابدأ التفعيل أولاً');
    if (!(await this.checkTotp(m.totpSecretEnc, code))) throw new BadRequestException('الرمز غير صحيح');
    const codes = generateRecoveryCodes();
    await this.dbs.tx(async (tx) => {
      await tx.update(members).set({ totpEnrolledAt: new Date() }).where(eq(members.id, m.id));
      await tx.delete(recoveryCodes).where(eq(recoveryCodes.memberId, m.id));
      await tx.insert(recoveryCodes).values(codes.map((c) => ({ memberId: m.id, codeHash: sha256(c) })));
      await this.activate(ctx, tx);
      await this.audit.log({ actorId: m.id, action: 'auth.2fa_enrolled', ctx }, tx);
    });
    return { recoveryCodes: codes };
  }

  async verifyCode(ctx: Ctx, code: string) {
    const [m] = await this.dbs.db.select().from(members).where(eq(members.id, ctx.actor.id));
    if (!m.totpSecretEnc || !(await this.checkTotp(m.totpSecretEnc, code))) {
      await this.audit.log({ actorId: m.id, action: 'auth.2fa_failed', ctx });
      throw new UnauthorizedException('رمز المصادقة غير صحيح');
    }
    await this.activate(ctx);
    await this.audit.log({ actorId: m.id, action: 'auth.login_complete', ctx });
  }

  async useRecoveryCode(ctx: Ctx, code: string) {
    const hash = sha256(code.trim().toLowerCase());
    const [row] = await this.dbs.db
      .select()
      .from(recoveryCodes)
      .where(and(eq(recoveryCodes.memberId, ctx.actor.id), eq(recoveryCodes.codeHash, hash), isNull(recoveryCodes.usedAt)));
    if (!row) {
      await this.audit.log({ actorId: ctx.actor.id, action: 'auth.recovery_failed', ctx });
      throw new UnauthorizedException('رمز الاسترداد غير صحيح أو مستخدم');
    }
    await this.dbs.tx(async (tx) => {
      await tx.update(recoveryCodes).set({ usedAt: new Date() }).where(eq(recoveryCodes.id, row.id));
      await this.activate(ctx, tx);
      await this.audit.log({ actorId: ctx.actor.id, action: 'auth.recovery_code_used', ctx }, tx);
    });
  }

  async changePassword(ctx: Ctx, newPassword: string) {
    await this.dbs.tx(async (tx) => {
      await tx
        .update(members)
        .set({ passwordHash: await hashPassword(newPassword), mustChangePassword: false })
        .where(eq(members.id, ctx.actor.id));
      await this.audit.log({ actorId: ctx.actor.id, action: 'auth.password_changed', ctx }, tx);
    });
  }

  async logout(ctx: Ctx) {
    await this.dbs.db.update(sessions).set({ revokedAt: new Date() }).where(eq(sessions.id, ctx.sessionId));
    await this.audit.log({ actorId: ctx.actor.id, action: 'auth.logout', ctx });
  }

  async me(ctx: Ctx) {
    return {
      id: ctx.actor.id,
      username: ctx.actor.username,
      fullNameAr: ctx.actor.fullNameAr,
      stage: ctx.stage,
      mustChangePassword: ctx.actor.mustChangePassword,
      isSecretariat: ctx.effective.isSecretariat,
      memberships: ctx.effective.memberships,
      permissions: ctx.effective.permissions,
      viewAs: ctx.viewAs
        ? { id: ctx.viewAs.id, mode: ctx.viewAs.mode, targetLabel: ctx.viewAs.targetLabel, startedAt: ctx.viewAs.startedAt }
        : null,
    };
  }

  private async checkTotp(secretEnc: string, code: string) {
    const r = await verify({ secret: decrypt(secretEnc), token: code, epochTolerance: 30 });
    return r.valid;
  }
}
