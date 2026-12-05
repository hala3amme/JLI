import { ForbiddenException } from '@nestjs/common';
import { Ctx } from './context';

export const inCommittee = (ctx: Ctx, code: string) => ctx.effective.memberships.some((m) => m.committeeCode === code);
export const hasRole = (ctx: Ctx, code: string, ...roles: string[]) =>
  ctx.effective.memberships.some((m) => m.committeeCode === code && roles.includes(m.role));
export const canSeeCommittee = (ctx: Ctx, code: string) =>
  ctx.effective.isSecretariat || inCommittee(ctx, code) || ctx.effective.permissions.includes(13);

export function needKey(ctx: Ctx, key: number) {
  if (!ctx.effective.permissions.includes(key)) throw new ForbiddenException('لا تملك الصلاحية المطلوبة لهذا الإجراء');
}
export function needMember(ctx: Ctx, code: string) {
  if (!inCommittee(ctx, code)) throw new ForbiddenException('هذا الإجراء يخص لجنة ليست لجنتك');
}
