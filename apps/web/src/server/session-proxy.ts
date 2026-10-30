import { ApiProblemError } from '../shared/api/api-error';
import { randomUUID } from 'node:crypto';
import { apiFetch, apiRequest } from './api-client';
import { filteredApiHeaders } from './request-security';
import { safeProblemResponse } from './safe-response';
import { parseSessionTokenPair, type SessionTokenPair } from './session-cookies';

const MAX_MULTIPART_BODY_BYTES = 5 * 1024 * 1024 + 16 * 1024;

async function readMultipartBody(request: Request): Promise<ArrayBuffer | undefined> {
  const declaredLength = Number(request.headers.get('content-length'));
  if (Number.isFinite(declaredLength) && declaredLength > MAX_MULTIPART_BODY_BYTES) return undefined;
  if (!request.body) return new ArrayBuffer(0);
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_MULTIPART_BODY_BYTES) {
      await reader.cancel();
      return undefined;
    }
    chunks.push(value);
  }
  const result = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return result.buffer;
}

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
  const suppliedRequestId = request.headers.get('x-request-id')?.trim() ?? '';
  const requestId = /^[A-Za-z0-9-]{8,64}$/u.test(suppliedRequestId) ? suppliedRequestId : randomUUID();
  const suppliedCorrelationId = request.headers.get('x-correlation-id')?.trim() ?? '';
  const correlationId = /^[A-Za-z0-9-]{8,64}$/u.test(suppliedCorrelationId) ? suppliedCorrelationId : requestId;
  headers.set('x-request-id', requestId);
  headers.set('x-correlation-id', correlationId);
  let body: ArrayBuffer | undefined;
  if (!['GET', 'HEAD'].includes(method)) {
    const isMultipart = request.headers.get('content-type')?.toLowerCase().startsWith('multipart/form-data') ?? false;
    if (isMultipart) {
      body = await readMultipartBody(request);
      if (!body) return { response: safeProblemResponse(new ApiProblemError(413, 'FILE_TOO_LARGE')), clearSession: false };
    } else body = await request.arrayBuffer();
  }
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
      headers: { 'content-type': 'application/json', 'x-request-id': requestId, 'x-correlation-id': correlationId },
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
