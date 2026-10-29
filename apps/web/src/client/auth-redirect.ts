export function unauthorizedRedirectTarget(
  status: number,
  pathname: string,
  search: string,
): string | undefined {
  if (status !== 401 || (pathname !== '/app' && !pathname.startsWith('/app/'))) return undefined;
  return `/login?returnTo=${encodeURIComponent(`${pathname}${search}`)}`;
}
