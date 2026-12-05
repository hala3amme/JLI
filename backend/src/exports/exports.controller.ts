import { Controller, Get, Param, ParseUUIDPipe, Post, Res } from '@nestjs/common';
import { FastifyReply } from 'fastify';
import { Ctx, CurrentCtx } from '../common/context';
import { ExportsService } from './exports.service';

@Controller('api/secretariat/exports')
export class ExportsController {
  constructor(private readonly svc: ExportsService) {}
  @Get() list(@CurrentCtx() ctx: Ctx) { return this.svc.list(ctx); }
  @Post() create(@CurrentCtx() ctx: Ctx) { return this.svc.create(ctx); }
  @Get(':id/download')
  async download(@CurrentCtx() ctx: Ctx, @Param('id', ParseUUIDPipe) id: string, @Res() res: FastifyReply) {
    const buf = await this.svc.download(ctx, id);
    res.header('content-type', 'application/octet-stream').header('content-disposition', `attachment; filename="jli-backup-${id.slice(0, 8)}.jlix"`).send(buf);
  }
}
