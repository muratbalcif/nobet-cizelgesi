import { Injectable, NestMiddleware } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { RequestContext } from './request-context';
import { observabilityMetrics } from '../observability/observability-metrics';
import { writeStructuredLog } from '../observability/structured-log';

interface RequestWithHeaders extends Partial<RequestContext> {
  method?: string;
  baseUrl?: string;
  route?: { path?: string };
  path?: string;
  originalUrl?: string;
  headers: Record<string, string | string[] | undefined>;
}

interface ResponseWithHeaders {
  setHeader(name: string, value: string): void;
  statusCode?: number;
  once?(event: 'finish', listener: () => void): void;
}

@Injectable()
export class CorrelationIdMiddleware implements NestMiddleware {
  use(request: RequestWithHeaders, response: ResponseWithHeaders, next: () => void): void {
    const requestCandidate = request.headers['x-request-id'];
    const requestValue = typeof requestCandidate === 'string' ? requestCandidate.trim() : '';
    const requestId = /^[A-Za-z0-9-]{8,64}$/.test(requestValue) ? requestValue : randomUUID();
    const supplied = request.headers['x-correlation-id'];
    const candidate = typeof supplied === 'string' ? supplied.trim() : '';
    const correlationId = /^[A-Za-z0-9-]{8,64}$/.test(candidate) ? candidate : requestId;
    Object.assign(request, { requestId, correlationId });
    response.setHeader('x-request-id', requestId);
    response.setHeader('x-correlation-id', correlationId);
    const startedAt = Date.now();
    response.once?.('finish', () => {
      const rawRoute = request.route?.path ? `${request.baseUrl ?? ''}${request.route.path}` : request.path ?? request.originalUrl?.split('?')[0] ?? 'unmatched';
      const normalized = rawRoute.replace(/^\/(?:v1\/)+/u, '/').replace(/:[A-Za-z][A-Za-z0-9_]*/gu, ':id').replace(/[0-9a-f]{8}-[0-9a-f-]{27,}/giu, ':id');
      const route = rawRoute === 'unmatched' ? rawRoute : `/v1${normalized.startsWith('/') ? normalized : `/${normalized}`}`;
      const status = response.statusCode ?? 500;
      const durationSeconds = (Date.now() - startedAt) / 1000;
      observabilityMetrics.observeHttp({ method: request.method ?? 'OTHER', route, status, durationSeconds });
      writeStructuredLog(status >= 500 ? 'error' : 'info', 'api.request.completed', { requestId, correlationId, method: request.method, route, statusCode: status, durationMs: durationSeconds * 1000 });
    });
    next();
  }
}
