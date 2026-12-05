import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { jointRequestSchema, jointRespondSchema, jointReviewSchema } from '@jli/shared';
import { Ctx, CurrentCtx } from '../common/context';
import { parse } from '../common/parse';
import { JointService } from './joint.service';

const id = () => new ParseUUIDPipe();

@Controller('api/joint')
export class JointController {
  constructor(private readonly svc: JointService) {}
  @Get() list(@CurrentCtx() ctx: Ctx) { return this.svc.list(ctx); }
  @Post() create(@CurrentCtx() ctx: Ctx, @Body() body: unknown) { return this.svc.create(ctx, parse(jointRequestSchema, body)); }
  @Get(':id') view(@CurrentCtx() ctx: Ctx, @Param('id', id()) i: string) { return this.svc.view(ctx, i); }
  @Post(':id/respond') @HttpCode(200) respond(@CurrentCtx() ctx: Ctx, @Param('id', id()) i: string, @Body() body: unknown) { return this.svc.respond(ctx, i, parse(jointRespondSchema, body)); }
  @Post(':id/minute') createMinute(@CurrentCtx() ctx: Ctx, @Param('id', id()) i: string) { return this.svc.createMinute(ctx, i); }
  @Post(':id/send-to-partner') @HttpCode(200) send(@CurrentCtx() ctx: Ctx, @Param('id', id()) i: string) { return this.svc.sendToPartner(ctx, i); }
  @Post(':id/review') @HttpCode(200) review(@CurrentCtx() ctx: Ctx, @Param('id', id()) i: string, @Body() body: unknown) { return this.svc.review(ctx, i, parse(jointReviewSchema, body)); }
}
