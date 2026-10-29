import { Injectable, NestMiddleware } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { RequestContext } from './request-context';

interface RequestWithHeaders extends Partial<RequestContext> {
  headers: Record<string, string | string[] | undefined>;
}

interface ResponseWithHeaders {
  setHeader(name: string, value: string): void;
}

@Injectable()
export class CorrelationIdMiddleware implements NestMiddleware {
  use(request: RequestWithHeaders, response: ResponseWithHeaders, next: () => void): void {
    const requestId = randomUUID();
    const supplied = request.headers['x-correlation-id'];
    const candidate = typeof supplied === 'string' ? supplied.trim() : '';
    const correlationId = /^[A-Za-z0-9-]{8,64}$/.test(candidate) ? candidate : requestId;
    Object.assign(request, { requestId, correlationId });
    response.setHeader('x-correlation-id', correlationId);
    next();
  }
}
