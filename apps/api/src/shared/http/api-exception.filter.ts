import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus } from '@nestjs/common';
import { writeStructuredLog } from '../observability/structured-log';
import { randomUUID } from 'node:crypto';
import { RequestWithContext } from './request-context';

interface ProblemResponse {
  status(code: number): ProblemResponse;
  type(contentType: string): ProblemResponse;
  json(body: Record<string, unknown>): void;
}

const titles: Record<number, string> = {
  [HttpStatus.BAD_REQUEST]: 'Bad Request',
  [HttpStatus.UNAUTHORIZED]: 'Unauthorized',
  [HttpStatus.FORBIDDEN]: 'Forbidden',
  [HttpStatus.NOT_FOUND]: 'Not Found',
  [HttpStatus.CONFLICT]: 'Conflict',
  [HttpStatus.TOO_MANY_REQUESTS]: 'Too Many Requests',
  [HttpStatus.SERVICE_UNAVAILABLE]: 'Service Unavailable',
};

@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const request = http.getRequest<RequestWithContext>();
    const response = http.getResponse<ProblemResponse>();
    const status = exception instanceof HttpException ? exception.getStatus() : HttpStatus.INTERNAL_SERVER_ERROR;
    const code = this.safeCode(exception, status);
    const requestId = request.requestId ?? randomUUID();
    const correlationId = request.correlationId ?? requestId;
    const rawRoute = request.route?.path ? `${request.baseUrl ?? ''}${request.route.path}` : request.path ?? 'unmatched';
    const normalizedRoute = rawRoute.replace(/^\/(?:v1\/)+/u, '/').replace(/:[A-Za-z][A-Za-z0-9_]*/gu, ':id').replace(/[0-9a-f]{8}-[0-9a-f-]{27,}/giu, ':id');
    const route = rawRoute === 'unmatched' ? rawRoute : `/v1${normalizedRoute.startsWith('/') ? normalizedRoute : `/${normalizedRoute}`}`;
    writeStructuredLog(status >= 500 ? 'error' : 'warn', 'api.request.failed', { requestId, correlationId, method: request.method, route, statusCode: status, errorCode: code });
    const body: Record<string, unknown> = {
      type: 'about:blank',
      title: titles[status] ?? (status >= 500 ? 'Internal Server Error' : 'Request Failed'),
      status,
      code,
      requestId,
      correlationId,
    };
    const validationErrors = this.safeValidationErrors(exception, code);
    if (validationErrors) body.errors = validationErrors;
    response.status(status).type('application/problem+json').json(body);
  }

  private safeCode(exception: unknown, status: number): string {
    if (status >= 500) return 'INTERNAL_SERVER_ERROR';
    if (exception instanceof HttpException) {
      const body = exception.getResponse();
      const candidate = typeof body === 'string'
        ? body
        : typeof body === 'object' && body !== null && 'code' in body
          ? body.code
          : typeof body === 'object' && body !== null && 'message' in body
            ? body.message
            : undefined;
      if (typeof candidate === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/.test(candidate)) return candidate;
    }
    return status === 400 ? 'BAD_REQUEST' : status === 401 ? 'UNAUTHORIZED' : status === 403 ? 'FORBIDDEN' : 'REQUEST_FAILED';
  }

  private safeValidationErrors(exception: unknown, code: string): Array<{ field: string; rules: string[] }> | undefined {
    if (code !== 'VALIDATION_FAILED' || !(exception instanceof HttpException)) return undefined;
    const body = exception.getResponse();
    if (typeof body !== 'object' || body === null || !('errors' in body) || !Array.isArray(body.errors)) return undefined;
    const errors = body.errors.flatMap((item) => {
      if (typeof item !== 'object' || item === null || !('field' in item) || !('rules' in item)) return [];
      const field = item.field;
      const rules = item.rules;
      if (typeof field !== 'string' || !/^[A-Za-z0-9_.\[\]-]{1,120}$/u.test(field) || !Array.isArray(rules)) return [];
      return [{
        field,
        rules: rules.filter((rule): rule is string => typeof rule === 'string' && /^[A-Za-z][A-Za-z0-9]{0,63}$/u.test(rule)).slice(0, 12),
      }];
    });
    return errors.slice(0, 50);
  }
}
