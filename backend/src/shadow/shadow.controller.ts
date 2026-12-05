import { Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { Ctx, CurrentCtx } from '../common/context';
import { ShadowService } from './shadow.service';

@Controller('api/shadow')
export class ShadowController {
  constructor(private readonly svc: ShadowService) {}
  @Get() overview(@CurrentCtx() ctx: Ctx) { return this.svc.overview(ctx); }
  @Post(':committee/inspire') @HttpCode(200) inspire(@CurrentCtx() ctx: Ctx, @Param('committee') committee: string) { return this.svc.inspire(ctx, committee); }
}
