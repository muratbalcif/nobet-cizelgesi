'use client';

import { ApiProblemError, parseApiResponse } from '@/shared/api/api-error';
import { unauthorizedRedirectTarget } from './auth-redirect';

export async function webApi<T>(path: string, init: RequestInit = {}): Promise<T> {
  if (!path.startsWith('/') || path.startsWith('//') || path.includes('..')) {
    throw new ApiProblemError(400, 'INVALID_API_PATH');
  }
  const headers = new Headers(init.headers);
  headers.set('accept', 'application/json, application/problem+json');
  const response = await fetch(`/api/backend${path}`, {
    ...init,
    credentials: 'same-origin',
    cache: 'no-store',
    headers,
  });
  if (typeof window !== 'undefined') {
    const redirect = unauthorizedRedirectTarget(response.status, window.location.pathname, window.location.search);
    if (redirect) window.location.assign(redirect);
  }
  return parseApiResponse<T>(response);
}
