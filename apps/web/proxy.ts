import { NextRequest, NextResponse } from 'next/server';

export function proxy(request: NextRequest) {
  const hasSessionCookie = Boolean(request.cookies.get('nobet_access')?.value || request.cookies.get('nobet_refresh')?.value);
  if (!hasSessionCookie) {
    const login = new URL('/login', request.url);
    login.searchParams.set('returnTo', `${request.nextUrl.pathname}${request.nextUrl.search}`);
    return NextResponse.redirect(login);
  }
  return NextResponse.next();
}

export const config = { matcher: ['/app/:path*'] };
