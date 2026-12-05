import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import { viewAsStartSchema } from '@jli/shared';
import { AllowInViewAs, Ctx, CurrentCtx } from '../common/context';
import { parse } from '../common/parse';
import { ViewAsService } from './viewas.service';

@Controller('api/view-as')
export class ViewAsController {
  constructor(private readonly svc: ViewAsService) {}

  // Starting and stopping use the real identity, so they bypass the effective-identity secretariat check.
  @Post('start')
  @HttpCode(200)
  start(@CurrentCtx() ctx: Ctx, @Body() body: unknown) {
    return this.svc.start(ctx, parse(viewAsStartSchema, body));
  }

  @AllowInViewAs()
  @Post('stop')
  @HttpCode(200)
  stop(@CurrentCtx() ctx: Ctx) {
    return this.svc.stop(ctx);
  }

  @Get('history')
  history(@CurrentCtx() ctx: Ctx) {
    return ctx.effective.isSecretariat ? this.svc.history() : [];
  }
}
