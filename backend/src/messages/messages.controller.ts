import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { accessDecisionSchema, accessRequestSchema, sendMessageSchema } from '@jli/shared';
import { Ctx, CurrentCtx } from '../common/context';
import { parse } from '../common/parse';
import { MessagesService } from './messages.service';

@Controller('api/messages')
export class MessagesController {
  constructor(private readonly svc: MessagesService) {}
  @Get('threads') threads(@CurrentCtx() ctx: Ctx) { return this.svc.threads(ctx); }
  @Get('threads/all') all(@CurrentCtx() ctx: Ctx) { return this.svc.allThreads(ctx); }
  @Get('threads/:id') read(@CurrentCtx() ctx: Ctx, @Param('id', ParseUUIDPipe) id: string) { return this.svc.read(ctx, id); }
  @Post('to/:committee') send(@CurrentCtx() ctx: Ctx, @Param('committee') committee: string, @Body() body: unknown) { return this.svc.send(ctx, committee, parse(sendMessageSchema, body)); }
  @Post('threads/:id/access-requests') request(@CurrentCtx() ctx: Ctx, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) { return this.svc.requestAccess(ctx, id, parse(accessRequestSchema, body).reason); }
  @Post('access-requests/:id/decision') @HttpCode(200) decide(@CurrentCtx() ctx: Ctx, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) { return this.svc.decideAccess(ctx, id, parse(accessDecisionSchema, body).approve); }
  @Get('access-requests/pending') pending(@CurrentCtx() ctx: Ctx) { return this.svc.pendingPermits(ctx); }
}
