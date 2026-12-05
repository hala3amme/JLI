import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import {
  createMinuteSchema, detailedEditSchema, reopenDecisionSchema, reopenRequestSchema, resolveFlagSchema,
  returnMinuteSchema, textSourceSchema, transcriptEditSchema,
} from '@jli/shared';
import { Ctx, CurrentCtx } from '../common/context';
import { parse } from '../common/parse';
import { MinutesService } from './minutes.service';

const uuid = () => new ParseUUIDPipe();

@Controller('api')
export class MinutesController {
  constructor(private readonly svc: MinutesService) {}

  @Get('minutes')
  list(@CurrentCtx() ctx: Ctx, @Query('committee') committee?: string, @Query('status') status?: string) {
    return this.svc.list(ctx, committee, status);
  }

  @Post('minutes')
  create(@CurrentCtx() ctx: Ctx, @Body() body: unknown) {
    return this.svc.create(ctx, parse(createMinuteSchema, body));
  }

  @Get('minutes/:id')
  view(@CurrentCtx() ctx: Ctx, @Param('id', uuid()) id: string) {
    return this.svc.view(ctx, id);
  }

  @Get('minutes/:id/versions/:version')
  version(@CurrentCtx() ctx: Ctx, @Param('id', uuid()) id: string, @Param('version') version: string) {
    return this.svc.version(ctx, id, version);
  }

  @Post('minutes/:id/sources/text')
  addText(@CurrentCtx() ctx: Ctx, @Param('id', uuid()) id: string, @Body() body: unknown) {
    return this.svc.addText(ctx, id, parse(textSourceSchema, body).text);
  }

  /** Raw file body (audio, PDF, Word, text). The browser strips video and compresses audio before sending. */
  @Post('minutes/:id/sources/file')
  addFile(
    @CurrentCtx() ctx: Ctx, @Param('id', uuid()) id: string, @Body() body: unknown,
    @Query('filename') filename = '', @Query('videoStripped') videoStripped?: string, @Query('normalized16k') normalized16k?: string,
  ) {
    const buf = Buffer.isBuffer(body) ? body : Buffer.alloc(0);
    return this.svc.addFile(ctx, id, filename, buf, { videoStripped: videoStripped === '1', normalized16k: normalized16k === '1' });
  }

  @Post('minutes/:id/extract')
  @HttpCode(200)
  extract(@CurrentCtx() ctx: Ctx, @Param('id', uuid()) id: string) {
    return this.svc.extract(ctx, id);
  }

  @Post('minutes/:id/purify')
  @HttpCode(200)
  purify(@CurrentCtx() ctx: Ctx, @Param('id', uuid()) id: string) {
    return this.svc.purify(ctx, id);
  }

  @Put('minutes/:id/transcript')
  saveTranscript(@CurrentCtx() ctx: Ctx, @Param('id', uuid()) id: string, @Body() body: unknown) {
    return this.svc.saveTranscript(ctx, id, parse(transcriptEditSchema, body).text);
  }

  @Post('minutes/:id/lock-transcript')
  @HttpCode(200)
  lockTranscript(@CurrentCtx() ctx: Ctx, @Param('id', uuid()) id: string) {
    return this.svc.lockTranscript(ctx, id);
  }

  @Put('minutes/:id/detailed')
  saveDetailed(@CurrentCtx() ctx: Ctx, @Param('id', uuid()) id: string, @Body() body: unknown) {
    return this.svc.saveDetailed(ctx, id, parse(detailedEditSchema, body).text);
  }

  @Post('minutes/:id/flags/:flagId')
  @HttpCode(200)
  resolveFlag(@CurrentCtx() ctx: Ctx, @Param('id', uuid()) id: string, @Param('flagId', uuid()) flagId: string, @Body() body: unknown) {
    return this.svc.resolveFlag(ctx, id, flagId, parse(resolveFlagSchema, body));
  }

  @Post('minutes/:id/submit')
  @HttpCode(200)
  submit(@CurrentCtx() ctx: Ctx, @Param('id', uuid()) id: string) {
    return this.svc.submit(ctx, id);
  }

  @Post('minutes/:id/return')
  @HttpCode(200)
  returnIt(@CurrentCtx() ctx: Ctx, @Param('id', uuid()) id: string, @Body() body: unknown) {
    return this.svc.returnWithComments(ctx, id, parse(returnMinuteSchema, body).comments);
  }

  @Post('minutes/:id/approve')
  @HttpCode(200)
  approve(@CurrentCtx() ctx: Ctx, @Param('id', uuid()) id: string) {
    return this.svc.approve(ctx, id);
  }

  @Post('minutes/:id/reopen-requests')
  requestReopen(@CurrentCtx() ctx: Ctx, @Param('id', uuid()) id: string, @Body() body: unknown) {
    return this.svc.requestReopen(ctx, id, parse(reopenRequestSchema, body).reason);
  }

  @Post('reopen-requests/:requestId/decision')
  @HttpCode(200)
  decide(@CurrentCtx() ctx: Ctx, @Param('requestId', uuid()) requestId: string, @Body() body: unknown) {
    const b = parse(reopenDecisionSchema, body);
    return this.svc.decideReopen(ctx, requestId, b.approve, b.note);
  }

  @Get('secretariat/inbox')
  inbox(@CurrentCtx() ctx: Ctx) {
    return this.svc.inbox(ctx);
  }
}
