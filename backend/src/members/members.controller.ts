import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { createMemberSchema, freezeMemberSchema, setPermissionsSchema } from '@jli/shared';
import { z } from 'zod';
import { Ctx, CurrentCtx, RequireSecretariat } from '../common/context';
import { parse } from '../common/parse';
import { MembersService } from './members.service';

@RequireSecretariat()
@Controller('api')
export class MembersController {
  constructor(private readonly members: MembersService) {}

  @Get('members')
  list() {
    return this.members.list();
  }

  @Get('members/:id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.members.get(id);
  }

  @Post('members')
  create(@CurrentCtx() ctx: Ctx, @Body() body: unknown) {
    return this.members.create(ctx, parse(createMemberSchema, body));
  }

  @Put('members/:id/permissions')
  setPermissions(@CurrentCtx() ctx: Ctx, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.members.setPermissions(ctx, id, parse(setPermissionsSchema, body).permissions);
  }

  @Post('members/:id/freeze')
  @HttpCode(200)
  freeze(@CurrentCtx() ctx: Ctx, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parse(freezeMemberSchema, body);
    return this.members.freeze(ctx, id, b.reason, b.handedOverTo);
  }

  @Post('members/:id/unfreeze')
  @HttpCode(200)
  unfreeze(@CurrentCtx() ctx: Ctx, @Param('id', ParseUUIDPipe) id: string) {
    return this.members.unfreeze(ctx, id);
  }

  @Post('members/:id/reset-2fa')
  @HttpCode(200)
  reset2fa(@CurrentCtx() ctx: Ctx, @Param('id', ParseUUIDPipe) id: string) {
    return this.members.reset2fa(ctx, id);
  }

  @Get('permission-reviews/due')
  due() {
    return this.members.dueReviews();
  }

  @Post('permission-reviews/:permissionId')
  @HttpCode(200)
  review(@CurrentCtx() ctx: Ctx, @Param('permissionId', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const { outcome } = parse(z.object({ outcome: z.enum(['keep', 'revoke']) }), body);
    return this.members.review(ctx, id, outcome);
  }
}
