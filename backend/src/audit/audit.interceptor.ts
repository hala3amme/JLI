import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { catchError, from, mergeMap, Observable, throwError } from 'rxjs';
import { Ctx } from '../common/context';
import { AuditService } from './audit.service';

/** Fingerprint for every state-changing request, written before the response leaves (so it cannot be skipped). */
@Injectable()
export class AuditInterceptor implements NestInterceptor {
  constructor(private readonly audit: AuditService) {}

  intercept(ec: ExecutionContext, next: CallHandler): Observable<unknown> {
    const http = ec.switchToHttp();
    const req = http.getRequest<{ ctx?: Ctx; method: string; url: string; routeOptions?: { url?: string } }>();
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next.handle();
    const record = (status: number) =>
      req.ctx
        ? this.audit.log({
            actorId: req.ctx.actor.id,
            action: 'api.request',
            target: req.routeOptions?.url ?? req.url,
            details: { method: req.method, status },
            ctx: req.ctx,
          })
        : Promise.resolve();
    return next.handle().pipe(
      mergeMap((value) => from(record(http.getResponse().statusCode).then(() => value))),
      catchError((e: { status?: number }) => from(record(e?.status ?? 500)).pipe(mergeMap(() => throwError(() => e)))),
    );
  }
}
