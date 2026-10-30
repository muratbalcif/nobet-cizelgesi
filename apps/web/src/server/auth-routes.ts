import { NextResponse } from 'next/server';
import { ApiProblemError } from '../shared/api/api-error';
import { apiRequest } from './api-client';
import { isSameOriginMutation } from './request-security';
import { safeProblemResponse, safeUpstreamResponse } from './safe-response';
import {
  ACCESS_COOKIE,
  clearSessionCookies,
  getCookieValue,
  parseSessionTokenPair,
  REFRESH_COOKIE,
  setSessionCookies,
} from './session-cookies';
import { fetchWithSessionRefresh } from './session-proxy';

function rejectCrossOrigin(): NextResponse {
  return safeProblemResponse(new ApiProblemError(403, 'ORIGIN_INVALID'));
}

async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    throw new ApiProblemError(400, 'INVALID_REQUEST_BODY');
  }
}

function authRequest(body: unknown): RequestInit {
  return {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  };
}

function noStoreJson(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, { status, headers: { 'cache-control': 'no-store' } });
}

export async function loginRoute(request: Request): Promise<NextResponse> {
  if (!isSameOriginMutation(request)) return rejectCrossOrigin();
  try {
    const credentials = await readJson(request);
    const response = await apiRequest<unknown>('/auth/login', authRequest(credentials));
    const tokens = parseSessionTokenPair(response);
    const result = noStoreJson({ success: true });
    setSessionCookies(result, tokens);
    return result;
  } catch (error) {
    return safeProblemResponse(error);
  }
}

export async function firebaseSessionRoute(request: Request): Promise<NextResponse> {
  if (!isSameOriginMutation(request)) return rejectCrossOrigin();
  try {
    const body = await readJson(request);
    if (typeof body !== 'object' || body === null || Array.isArray(body)) {
      throw new ApiProblemError(400, 'FIREBASE_TOKEN_INVALID');
    }
    const idToken = (body as Record<string, unknown>).idToken;
    if (typeof idToken !== 'string' || idToken.length < 100 || idToken.length > 8192) {
      throw new ApiProblemError(400, 'FIREBASE_TOKEN_INVALID');
    }
    const response = await apiRequest<unknown>('/auth/firebase/session', authRequest({ idToken }));
    const tokens = parseSessionTokenPair(response);
    const result = noStoreJson({ success: true });
    setSessionCookies(result, tokens);
    return result;
  } catch (error) {
    return safeProblemResponse(error);
  }
}

export async function registerRoute(request: Request): Promise<NextResponse> {
  if (!isSameOriginMutation(request)) return rejectCrossOrigin();
  try {
    const body = await readJson(request);
    const result = await apiRequest<{ message: string }>('/auth/register', authRequest(body));
    return noStoreJson({ message: result.message });
  } catch (error) {
    return safeProblemResponse(error);
  }
}

export async function resendVerificationRoute(request: Request): Promise<NextResponse> {
  if (!isSameOriginMutation(request)) return rejectCrossOrigin();
  try {
    const body = await readJson(request);
    const result = await apiRequest<{ message: string }>('/auth/resend-verification', authRequest(body));
    return noStoreJson({ message: result.message }, 202);
  } catch (error) {
    return safeProblemResponse(error);
  }
}

export async function verifyEmailRoute(request: Request): Promise<NextResponse> {
  if (!isSameOriginMutation(request)) return rejectCrossOrigin();
  try {
    const body = await readJson(request);
    await apiRequest('/auth/verify-email', authRequest(body));
    return noStoreJson({ success: true });
  } catch (error) {
    return safeProblemResponse(error);
  }
}

export async function logoutRoute(request: Request): Promise<NextResponse> {
  if (!isSameOriginMutation(request)) return rejectCrossOrigin();
  const cookieHeader = request.headers.get('cookie');
  const accessToken = getCookieValue(cookieHeader, ACCESS_COOKIE);
  const refreshToken = getCookieValue(cookieHeader, REFRESH_COOKIE);
  let result: NextResponse;
  try {
    if (accessToken || refreshToken) {
      await apiRequest(
        '/auth/logout',
        authRequest(refreshToken ? { refreshToken } : {}),
        refreshToken ? undefined : accessToken,
      );
    }
    result = noStoreJson({ success: true });
  } catch (error) {
    result = safeProblemResponse(error);
  }
  clearSessionCookies(result);
  return result;
}

interface WorkspaceSummary {
  id: string;
  name: string;
  unitName: string;
  timezone: string;
  role: 'OWNER' | 'SCHEDULER' | 'VIEWER';
}

function isWorkspaceSummary(value: unknown): value is WorkspaceSummary {
  if (typeof value !== 'object' || value === null) return false;
  const workspace = value as Record<string, unknown>;
  return typeof workspace.id === 'string' &&
    typeof workspace.name === 'string' &&
    typeof workspace.unitName === 'string' &&
    typeof workspace.timezone === 'string' &&
    ['OWNER', 'SCHEDULER', 'VIEWER'].includes(String(workspace.role));
}

export async function sessionRoute(request: Request): Promise<NextResponse> {
  const cookieHeader = request.headers.get('cookie');
  const accessToken = getCookieValue(cookieHeader, ACCESS_COOKIE);
  const refreshToken = getCookieValue(cookieHeader, REFRESH_COOKIE);
  if (!accessToken && !refreshToken) {
    const response = safeProblemResponse(new ApiProblemError(401, 'AUTH_REQUIRED'));
    clearSessionCookies(response);
    return response;
  }

  const result = await fetchWithSessionRefresh(request, '/workspaces', { accessToken, refreshToken });
  if (!result.response.ok) {
    const response = await safeUpstreamResponse(result.response);
    if (result.clearSession) clearSessionCookies(response);
    return response;
  }

  try {
    const workspaces: unknown = await result.response.json();
    if (!Array.isArray(workspaces) || !workspaces.every(isWorkspaceSummary)) {
      throw new ApiProblemError(502, 'INVALID_API_RESPONSE');
    }
    const response = noStoreJson({ workspaces });
    if (result.rotatedTokens) setSessionCookies(response, result.rotatedTokens);
    return response;
  } catch (error) {
    const response = safeProblemResponse(error);
    if (result.clearSession) clearSessionCookies(response);
    return response;
  }
}

