export function isSameOriginMutation(request: Request): boolean {
  const origin = request.headers.get('origin');
  if (!origin) return false;
  try {
    const requestUrl = new URL(request.url);
    const forwardedHost = request.headers.get('x-forwarded-host')?.split(',')[0]?.trim();
    const host = request.headers.get('host') || forwardedHost || requestUrl.host;
    const forwardedProto = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim();
    const protocol = forwardedProto ? `${forwardedProto.replace(/:$/, '')}:` : requestUrl.protocol;
    const expectedOrigin = new URL(`${protocol}//${host}`).origin;
    const suppliedOrigin = new URL(origin);
    return suppliedOrigin.origin === origin && suppliedOrigin.origin === expectedOrigin;
  } catch {
    return false;
  }
}

const WORKSPACE_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;

export function workspaceApiPath(segments: string[], method: string): string | null {
  if (segments.length === 1 && segments[0] === 'workspaces' && ['GET', 'POST'].includes(method)) {
    return '/workspaces';
  }
  if (segments.length === 2 && segments[0] === 'workspaces' && WORKSPACE_ID.test(segments[1] ?? '') && method === 'GET') {
    return `/workspaces/${segments[1]}`;
  }
  return null;
}

export function filteredApiHeaders(incoming: Headers): Headers {
  const outgoing = new Headers();
  for (const name of ['accept', 'content-type']) {
    const value = incoming.get(name);
    if (value) outgoing.set(name, value);
  }
  return outgoing;
}
