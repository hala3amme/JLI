import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Observable, tap } from 'rxjs';
import { Ctx } from '../common/context';
import { AuditService } from './audit.service';

/** Fingerprint for every state-changing request, on top of the specific events services record. */
@Injectable()
export class AuditInterceptor implements NestInterceptor {
  constructor(private readonly audit: AuditService) {}

  intercept(ec: ExecutionContext, next: CallHandler): Observable<unknown> {
    const http = ec.switchToHttp();
    const req = http.getRequest<{ ctx?: Ctx; method: string; url: string; routeOptions?: { url?: string } }>();
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next.handle();
    const done = (status: number) => {
      if (!req.ctx) return;
      void this.audit
        .log({
          actorId: req.ctx.actor.id,
          action: 'api.request',
          target: req.routeOptions?.url ?? req.url,
          details: { method: req.method, status },
          ctx: req.ctx,
        })
        .catch(() => undefined);
    };
    return next.handle().pipe(
      tap({
        next: () => done(http.getResponse().statusCode),
        error: (e: { status?: number }) => done(e?.status ?? 500),
      }),
    );
  }
}
