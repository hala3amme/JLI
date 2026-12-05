import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { TIMELINE_LEVELS, milestoneDoneSchema, milestoneSchema } from '@jli/shared';
import { BadRequestException } from '@nestjs/common';
import { Ctx, CurrentCtx } from '../common/context';
import { parse } from '../common/parse';
import { Level } from './buckets';
import { PlanningService } from './planning.service';

@Controller('api')
export class PlanningController {
  constructor(private readonly svc: PlanningService) {}
  @Get('milestones') list(@CurrentCtx() ctx: Ctx, @Query('committee') committee?: string) { return this.svc.list(ctx, committee); }
  @Post('milestones') create(@CurrentCtx() ctx: Ctx, @Body() body: unknown) { return this.svc.create(ctx, parse(milestoneSchema, body)); }
  @Post('milestones/:id/complete') @HttpCode(200) complete(@CurrentCtx() ctx: Ctx, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) { return this.svc.complete(ctx, id, parse(milestoneDoneSchema, body).actualDate); }
  @Get('timeline') timeline(@CurrentCtx() ctx: Ctx, @Query('level') level = 'monthly', @Query('committee') committee?: string) {
    if (!(TIMELINE_LEVELS as readonly string[]).includes(level)) throw new BadRequestException('مستوى غير صالح');
    return this.svc.timeline(ctx, level as Level, committee);
  }
  @Get('conflicts') conflicts(@CurrentCtx() ctx: Ctx) { return this.svc.conflicts(ctx); }
}
