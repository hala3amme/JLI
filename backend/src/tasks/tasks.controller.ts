import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { blockerSchema, createTaskSchema, evidenceSchema, taskReviewSchema, taskStatusSchema } from '@jli/shared';
import { Ctx, CurrentCtx } from '../common/context';
import { parse } from '../common/parse';
import { TasksService } from './tasks.service';

@Controller('api')
export class TasksController {
  constructor(private readonly svc: TasksService) {}

  @Get('tasks')
  list(@CurrentCtx() ctx: Ctx, @Query('committee') committee?: string, @Query('mine') mine?: string, @Query('status') status?: string) {
    return this.svc.list(ctx, { committee, mine: mine === '1', status });
  }
  @Post('tasks')
  create(@CurrentCtx() ctx: Ctx, @Body() body: unknown) {
    return this.svc.create(ctx, parse(createTaskSchema, body));
  }
  @Get('tasks/:id')
  view(@CurrentCtx() ctx: Ctx, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.view(ctx, id);
  }
  @Put('tasks/:id/status')
  status(@CurrentCtx() ctx: Ctx, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.svc.setStatus(ctx, id, parse(taskStatusSchema, body).status);
  }
  @Post('tasks/:id/blockers')
  @HttpCode(200)
  blocker(@CurrentCtx() ctx: Ctx, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.svc.addBlocker(ctx, id, parse(blockerSchema, body).blockedByTaskId);
  }
  @Post('tasks/:id/evidence')
  evidence(@CurrentCtx() ctx: Ctx, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.svc.submitEvidence(ctx, id, parse(evidenceSchema, body).note);
  }
  @Post('tasks/:id/review')
  @HttpCode(200)
  review(@CurrentCtx() ctx: Ctx, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parse(taskReviewSchema, body);
    return this.svc.review(ctx, id, b.outcome, b.note);
  }
  @Get('decisions')
  decisions(@CurrentCtx() ctx: Ctx, @Query('committee') committee?: string) {
    return this.svc.decisions(ctx, committee);
  }
  @Get('committees/:code/say-do')
  sayDo(@CurrentCtx() ctx: Ctx, @Param('code') code: string) {
    return this.svc.sayDo(ctx, code);
  }
}
