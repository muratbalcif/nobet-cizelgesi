import { ApiProblemError } from '../shared/api/api-error';
import { apiFetch, apiRequest } from './api-client';
import { filteredApiHeaders } from './request-security';
import { safeProblemResponse } from './safe-response';
import { parseSessionTokenPair, type SessionTokenPair } from './session-cookies';

export interface SessionCredentials {
  accessToken?: string;
  refreshToken?: string;
}

export interface SessionProxyResult {
  response: Response;
  rotatedTokens?: SessionTokenPair;
  clearSession: boolean;
}

export async function fetchWithSessionRefresh(
  request: Request,
  apiPath: string,
  credentials: SessionCredentials,
): Promise<SessionProxyResult> {
  const method = request.method.toUpperCase();
  const headers = filteredApiHeaders(request.headers);
  const body = ['GET', 'HEAD'].includes(method) ? undefined : await request.clone().text();
  const init: RequestInit = { method, headers, ...(body ? { body } : {}) };

  let upstream: Response;
  try {
    upstream = credentials.accessToken
      ? await apiFetch(apiPath, init, credentials.accessToken)
      : new Response(null, { status: 401 });
  } catch {
    return { response: safeProblemResponse(new ApiProblemError(502, 'API_UNAVAILABLE')), clearSession: false };
  }
  if (upstream.status !== 401) return { response: upstream, clearSession: false };
  if (!credentials.refreshToken) return { response: upstream, clearSession: true };

  let rotatedTokens: SessionTokenPair;
  try {
    const value: unknown = await apiRequest('/auth/refresh', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ refreshToken: credentials.refreshToken }),
    });
    rotatedTokens = parseSessionTokenPair(value);
  } catch (error) {
    const clearSession = error instanceof ApiProblemError && error.status === 401;
    return { response: safeProblemResponse(error), clearSession };
  }

  try {
    const retry = await apiFetch(apiPath, init, rotatedTokens.accessToken);
    return {
      response: retry,
      rotatedTokens,
      clearSession: retry.status === 401,
    };
  } catch {
    return {
      response: safeProblemResponse(new ApiProblemError(502, 'API_UNAVAILABLE')),
      rotatedTokens,
      clearSession: false,
    };
  }
}
