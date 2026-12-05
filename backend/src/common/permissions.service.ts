import { Injectable } from '@nestjs/common';
import { and, eq, gt, isNull, or, sql } from 'drizzle-orm';
import { SECRETARIAT_COMMITTEE } from '@jli/shared';
import { DbService } from '../db/db';
import { committeeMemberships, memberPermissions } from '../db/schema';
import { EffectiveAccess } from './context';

@Injectable()
export class PermissionsService {
  constructor(private readonly dbs: DbService) {}

  async accessFor(memberId: string): Promise<EffectiveAccess> {
    const now = new Date();
    const memberships = await this.dbs.db
      .select({ committeeCode: committeeMemberships.committeeCode, role: committeeMemberships.role })
      .from(committeeMemberships)
      .where(
        and(
          eq(committeeMemberships.memberId, memberId),
          or(isNull(committeeMemberships.validTo), gt(committeeMemberships.validTo, now)),
        ),
      );
    const perms = await this.dbs.db
      .select({ key: memberPermissions.permissionKey })
      .from(memberPermissions)
      .where(
        and(
          eq(memberPermissions.memberId, memberId),
          eq(memberPermissions.isEnabled, true),
          or(
            eq(memberPermissions.durationMode, 'permanent'),
            and(eq(memberPermissions.durationMode, 'temporary'), gt(memberPermissions.expiresAt, sql`NOW()`)),
          ),
        ),
      );
    return {
      memberships,
      permissions: perms.map((p) => p.key).sort((a, b) => a - b),
      isSecretariat: memberships.some(
        (m) => m.committeeCode === SECRETARIAT_COMMITTEE && ['secretary', 'secretary_assistant'].includes(m.role),
      ),
    };
  }

  /** Access for "preview by role": the role's shape with no individual grants. */
  accessForRole(role: string): EffectiveAccess {
    return {
      memberships: [{ committeeCode: '*', role }],
      permissions: [],
      isSecretariat: false,
    };
  }
}
