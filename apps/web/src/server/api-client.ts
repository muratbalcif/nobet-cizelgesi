import { ApiProblemError, parseApiResponse } from '../shared/api/api-error';
import { randomUUID } from 'node:crypto';

function apiBaseUrl(): URL {
  const configured = process.env.API_INTERNAL_BASE_URL ?? 'http://127.0.0.1:3000/v1';
  try {
    const url = new URL(configured);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
      throw new Error('invalid API base');
    }
    const internalHttpAllowed = process.env.API_INTERNAL_ALLOW_HTTP === 'true';
    if (process.env.NODE_ENV === 'production' && url.protocol !== 'https:' && !internalHttpAllowed) {
      throw new Error('insecure API base');
    }
    url.pathname = `${url.pathname.replace(/\/+$/, '')}/`;
    return url;
  } catch {
    throw new ApiProblemError(500, 'API_CONFIGURATION_INVALID');
  }
}

function apiUrl(path: string): URL {
  const [pathname = '', query] = path.split('?', 2);
  const segments = pathname.split('/').filter(Boolean);
  let decoded: string[];
  try {
    decoded = segments.map(decodeURIComponent);
  } catch {
    throw new ApiProblemError(400, 'INVALID_API_PATH');
  }
  if (
    segments.length === 0 ||
    decoded.some((segment) => segment === '.' || segment === '..' || /[\\/\u0000-\u001f]/.test(segment))
  ) {
    throw new ApiProblemError(400, 'INVALID_API_PATH');
  }
  const relative = decoded.map(encodeURIComponent).join('/') + (query ? `?${query}` : '');
  return new URL(relative, apiBaseUrl());
}

export function apiFetch(path: string, init: RequestInit = {}, accessToken?: string): Promise<Response> {
  const url = apiUrl(path);
  const headers = new Headers(init.headers);
  headers.set('accept', 'application/json, application/problem+json');
  const requestId = headers.get('x-request-id');
  const safeRequestId = requestId && /^[A-Za-z0-9-]{8,64}$/u.test(requestId) ? requestId : randomUUID();
  const correlationId = headers.get('x-correlation-id');
  headers.set('x-request-id', safeRequestId);
  headers.set('x-correlation-id', correlationId && /^[A-Za-z0-9-]{8,64}$/u.test(correlationId) ? correlationId : safeRequestId);
  headers.delete('authorization');
  if (accessToken) headers.set('authorization', `Bearer ${accessToken}`);
  return fetch(url, { ...init, headers, cache: 'no-store' });
}

export async function apiRequest<T>(path: string, init: RequestInit = {}, accessToken?: string): Promise<T> {
  const response = await apiFetch(path, init, accessToken);
  return parseApiResponse<T>(response);
}
