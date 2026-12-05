import { Controller, Get } from '@nestjs/common';
import { COMMITTEES, COMMITTEE_ROLES, PERMISSION_KEYS } from '@jli/shared';

@Controller('api/reference')
export class ReferenceController {
  @Get()
  all() {
    return { committees: COMMITTEES, roles: COMMITTEE_ROLES, permissionKeys: PERMISSION_KEYS };
  }
}
