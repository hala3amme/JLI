import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';

export interface EffectiveAccess {
  memberships: { committeeCode: string; role: string }[];
  permissions: number[];
  isSecretariat: boolean;
}

export interface Ctx {
  sessionId: string;
  stage: 'password_ok' | 'enroll_2fa' | 'active';
  actor: {
    id: string;
    username: string;
    fullNameAr: string;
    mustChangePassword: boolean;
    totpEnrolled: boolean;
  };
  /** What the actor really holds. */
  actual: EffectiveAccess;
  /** What the screens and permission checks see: the previewed identity during View As. */
  effective: EffectiveAccess;
  viewAs: null | {
    id: string;
    mode: 'role' | 'user';
    targetMemberId: string | null;
    targetRole: string | null;
    targetLabel: string;
    startedAt: string;
  };
  ip: string;
}

export const IS_PUBLIC = 'jli:public';
export const ALLOWED_STAGES = 'jli:stages';
export const ALLOW_PASSWORD_CHANGE = 'jli:allowPwd';
export const ALLOW_IN_VIEW_AS = 'jli:allowViewAs';
export const REQUIRE = 'jli:require';

export const Public = () => SetMetadata(IS_PUBLIC, true);
/** Route works for sessions still in these login stages (instead of fully active). */
export const Stages = (...s: Ctx['stage'][]) => SetMetadata(ALLOWED_STAGES, s);
export const AllowPasswordChange = () => SetMetadata(ALLOW_PASSWORD_CHANGE, true);
export const AllowInViewAs = () => SetMetadata(ALLOW_IN_VIEW_AS, true);
/** Route needs the Secretariat, or a specific permission key (both checked against the effective identity). */
export const RequireSecretariat = () => SetMetadata(REQUIRE, { secretariat: true });
export const RequirePermission = (key: number) => SetMetadata(REQUIRE, { permission: key });

export const CurrentCtx = createParamDecorator((_d: unknown, ec: ExecutionContext): Ctx =>
  ec.switchToHttp().getRequest().ctx);
