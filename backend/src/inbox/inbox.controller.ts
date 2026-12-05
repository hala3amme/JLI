import { Controller, Get } from '@nestjs/common';
import { Ctx, CurrentCtx } from '../common/context';
import { InboxService } from './inbox.service';

@Controller('api')
export class InboxController {
  constructor(private readonly svc: InboxService) {}
  @Get('me/inbox') mine(@CurrentCtx() ctx: Ctx) { return this.svc.mine(ctx); }
  @Get('secretariat/radar') radar(@CurrentCtx() ctx: Ctx) { return this.svc.radar(ctx); }
}
