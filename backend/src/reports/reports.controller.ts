import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { correctionSchema, reportSchema } from '@jli/shared';
import { Ctx, CurrentCtx } from '../common/context';
import { parse } from '../common/parse';
import { ReportsService } from './reports.service';

@Controller('api/reports')
export class ReportsController {
  constructor(private readonly svc: ReportsService) {}
  @Get() list(@CurrentCtx() ctx: Ctx) { return this.svc.list(ctx); }
  @Post() generate(@CurrentCtx() ctx: Ctx, @Body() body: unknown) { return this.svc.generate(ctx, parse(reportSchema, body)); }
  @Get('corrections') corrections(@CurrentCtx() ctx: Ctx, @Query('report') report?: string) { return this.svc.corrections(ctx, report); }
  @Get(':id') view(@CurrentCtx() ctx: Ctx, @Param('id', ParseUUIDPipe) id: string) { return this.svc.view(ctx, id); }
  @Get(':id/drill') drill(@CurrentCtx() ctx: Ctx, @Param('id', ParseUUIDPipe) id: string, @Query('metric') metric = '') { return this.svc.drill(ctx, id, metric); }
  @Post(':id/publish') @HttpCode(200) publish(@CurrentCtx() ctx: Ctx, @Param('id', ParseUUIDPipe) id: string) { return this.svc.publish(ctx, id); }
  @Post(':id/corrections') addCorrection(@CurrentCtx() ctx: Ctx, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) { return this.svc.addCorrection(ctx, id, parse(correctionSchema, body)); }
}
