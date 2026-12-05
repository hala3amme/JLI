import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { boardSessionSchema, proposalDecisionSchema, proposalSchema } from '@jli/shared';
import { z } from 'zod';
import { Ctx, CurrentCtx } from '../common/context';
import { parse } from '../common/parse';
import { AgendaService } from './agenda.service';

@Controller('api/agenda')
export class AgendaController {
  constructor(private readonly svc: AgendaService) {}

  @Get('proposals')
  list(@CurrentCtx() ctx: Ctx, @Query('status') status?: string) { return this.svc.list(ctx, status); }
  @Post('proposals')
  propose(@CurrentCtx() ctx: Ctx, @Body() body: unknown) { return this.svc.propose(ctx, parse(proposalSchema, body)); }
  @Post('proposals/:id/decision')
  @HttpCode(200)
  decide(@CurrentCtx() ctx: Ctx, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) { return this.svc.decide(ctx, id, parse(proposalDecisionSchema, body)); }
  @Get('sessions')
  sessions(@CurrentCtx() ctx: Ctx) { return this.svc.sessions(ctx); }
  @Post('sessions')
  createSession(@CurrentCtx() ctx: Ctx, @Body() body: unknown) { return this.svc.createSession(ctx, parse(boardSessionSchema, body)); }
  @Post('minutes/:id/import')
  importAgenda(@CurrentCtx() ctx: Ctx, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.svc.importToMinute(ctx, id, parse(z.object({ sessionId: z.string().uuid() }), body).sessionId);
  }
}
