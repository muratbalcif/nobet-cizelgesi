import { NextResponse } from 'next/server';
import { ApiProblemError } from '../shared/api/api-error';

const titles: Record<number, string> = {
  400: 'Bad Request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  409: 'Conflict',
  429: 'Too Many Requests',
  502: 'Bad Gateway',
  503: 'Service Unavailable',
};

export function safeProblemResponse(error: unknown): NextResponse {
  const problem = error instanceof ApiProblemError
    ? error
    : new ApiProblemError(502, 'API_UNAVAILABLE');
  const headers = new Headers({
    'cache-control': 'private, no-store, no-cache, max-age=0, must-revalidate',
    'pragma': 'no-cache',
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    'content-type': 'application/problem+json; charset=utf-8',
  });
  if (problem.correlationId) headers.set('x-correlation-id', problem.correlationId);
  if (problem.requestId) headers.set('x-request-id', problem.requestId);
  return NextResponse.json({
    type: 'about:blank',
    title: titles[problem.status] ?? (problem.status >= 500 ? 'Internal Server Error' : 'Request Failed'),
    status: problem.status,
    code: problem.code,
    ...(problem.correlationId ? { correlationId: problem.correlationId } : {}),
    ...(problem.requestId ? { requestId: problem.requestId } : {}),
  }, { status: problem.status, headers });
}

export async function safeUpstreamResponse(upstream: Response): Promise<NextResponse> {
  const headers = new Headers({
    'cache-control': 'private, no-store, no-cache, max-age=0, must-revalidate',
    'pragma': 'no-cache',
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    'content-type': upstream.headers.get('content-type') ?? 'application/json; charset=utf-8',
  });
  const correlationId = upstream.headers.get('x-correlation-id');
  if (correlationId) headers.set('x-correlation-id', correlationId);
  const requestId = upstream.headers.get('x-request-id');
  if (requestId) headers.set('x-request-id', requestId);
  const disposition = upstream.headers.get('content-disposition');
  if (disposition && (/^attachment; filename="nobet-cizelgesi-r\d+-a[34]-(?:detail|matrix)\.pdf"$/u.test(disposition)
    || /^attachment; filename="nobet-cizelgesi-r\d+\.xlsx"$/u.test(disposition))) {
    headers.set('content-disposition', disposition);
  }
  headers.set('content-security-policy', "default-src 'none'; sandbox");
  headers.set('cross-origin-resource-policy', 'same-origin');
  headers.set('vary', 'Cookie, Authorization');
  const body = await upstream.arrayBuffer();
  return new NextResponse(body, { status: upstream.status, headers });
}
