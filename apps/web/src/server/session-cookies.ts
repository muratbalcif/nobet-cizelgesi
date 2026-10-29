import { NextResponse } from 'next/server';
import { ApiProblemError } from '../shared/api/api-error';

export const ACCESS_COOKIE = 'nobet_access';
export const REFRESH_COOKIE = 'nobet_refresh';

export interface SessionTokenPair {
  accessToken: string;
  refreshToken: string;
  tokenType: 'Bearer';
  expiresAt: string;
  refreshExpiresAt: string;
}

export interface SessionCookieOptions {
  httpOnly: true;
  secure: boolean;
  sameSite: 'lax';
  path: '/';
  expires: Date;
  maxAge?: number;
}

export function sessionCookieOptions(
  name: typeof ACCESS_COOKIE | typeof REFRESH_COOKIE,
  expiresAt: Date,
): SessionCookieOptions {
  void name;
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    expires: expiresAt,
  };
}

export function parseSessionTokenPair(value: unknown): SessionTokenPair {
  if (typeof value !== 'object' || value === null) throw new ApiProblemError(502, 'INVALID_API_RESPONSE');
  const candidate = value as Partial<SessionTokenPair>;
  const tokenPattern = /^[a-f0-9]{64}$/i;
  if (
    typeof candidate.accessToken !== 'string' || !tokenPattern.test(candidate.accessToken) ||
    typeof candidate.refreshToken !== 'string' || !tokenPattern.test(candidate.refreshToken) ||
    candidate.tokenType !== 'Bearer' ||
    typeof candidate.expiresAt !== 'string' || Number.isNaN(Date.parse(candidate.expiresAt)) ||
    typeof candidate.refreshExpiresAt !== 'string' || Number.isNaN(Date.parse(candidate.refreshExpiresAt))
  ) {
    throw new ApiProblemError(502, 'INVALID_API_RESPONSE');
  }
  return candidate as SessionTokenPair;
}

export function getCookieValue(cookieHeader: string | null, name: string): string | undefined {
  if (!cookieHeader) return undefined;
  for (const item of cookieHeader.split(';')) {
    const separator = item.indexOf('=');
    if (separator < 0 || item.slice(0, separator).trim() !== name) continue;
    return item.slice(separator + 1).trim();
  }
  return undefined;
}

export function setSessionCookies(response: NextResponse, tokens: SessionTokenPair): void {
  response.cookies.set(ACCESS_COOKIE, tokens.accessToken, sessionCookieOptions(ACCESS_COOKIE, new Date(tokens.expiresAt)));
  response.cookies.set(REFRESH_COOKIE, tokens.refreshToken, sessionCookieOptions(REFRESH_COOKIE, new Date(tokens.refreshExpiresAt)));
}

export function clearSessionCookies(response: NextResponse): void {
  const expired = new Date(0);
  response.cookies.set(ACCESS_COOKIE, '', { ...sessionCookieOptions(ACCESS_COOKIE, expired), maxAge: 0 });
  response.cookies.set(REFRESH_COOKIE, '', { ...sessionCookieOptions(REFRESH_COOKIE, expired), maxAge: 0 });
}
