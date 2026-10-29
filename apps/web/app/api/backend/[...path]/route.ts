import { NextResponse } from 'next/server';
import { ApiProblemError } from '@/shared/api/api-error';
import { fetchWithSessionRefresh } from '@/server/session-proxy';
import { safeProblemResponse, safeUpstreamResponse } from '@/server/safe-response';
import { ACCESS_COOKIE, clearSessionCookies, getCookieValue, REFRESH_COOKIE, setSessionCookies } from '@/server/session-cookies';
import { isSameOriginMutation, workspaceApiPath } from '@/server/request-security';

interface RouteContext {
  params: Promise<{ path: string[] }>;
}

async function proxy(request: Request, context: RouteContext): Promise<NextResponse> {
  const method = request.method.toUpperCase();
  if (!['GET', 'POST', 'PATCH', 'DELETE'].includes(method)) return safeProblemResponse(new ApiProblemError(404, 'ROUTE_NOT_FOUND'));
  if (method !== 'GET' && !isSameOriginMutation(request)) {
    return safeProblemResponse(new ApiProblemError(403, 'ORIGIN_INVALID'));
  }

  const { path } = await context.params;
  const apiPath = workspaceApiPath(path, method);
  if (!apiPath) return safeProblemResponse(new ApiProblemError(404, 'ROUTE_NOT_FOUND'));

  const url = new URL(request.url);
  const target = `${apiPath}${url.search}`;
  const result = await fetchWithSessionRefresh(request, target, {
    accessToken: getCookieValue(request.headers.get('cookie'), ACCESS_COOKIE),
    refreshToken: getCookieValue(request.headers.get('cookie'), REFRESH_COOKIE),
  });
  const response = await safeUpstreamResponse(result.response);
  if (result.rotatedTokens) setSessionCookies(response, result.rotatedTokens);
  if (result.clearSession) clearSessionCookies(response);
  return response;
}

export const GET = proxy;
export const POST = proxy;
export const PATCH = proxy;
export const DELETE = proxy;
