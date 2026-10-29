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
  if (segments.length === 3 && segments[0] === 'workspaces' && WORKSPACE_ID.test(segments[1] ?? '')
    && segments[2] === 'dashboard' && method === 'GET') {
    return `/workspaces/${segments[1]}/dashboard`;
  }
  if (segments.length === 3 && segments[0] === 'workspaces' && WORKSPACE_ID.test(segments[1] ?? '')
    && segments[2] === 'employees' && ['GET', 'POST'].includes(method)) {
    return `/workspaces/${segments[1]}/employees`;
  }
  if (segments.length === 5 && segments[0] === 'workspaces' && WORKSPACE_ID.test(segments[1] ?? '')
    && segments[2] === 'employees' && segments[3] === 'imports' && segments[4] === 'preview' && method === 'POST') {
    return `/workspaces/${segments[1]}/employees/imports/preview`;
  }
  if (segments.length === 4 && segments[0] === 'workspaces' && WORKSPACE_ID.test(segments[1] ?? '')
    && segments[2] === 'employees' && segments[3] === 'imports' && method === 'POST') {
    return `/workspaces/${segments[1]}/employees/imports`;
  }
  if (segments.length === 4 && segments[0] === 'workspaces' && WORKSPACE_ID.test(segments[1] ?? '')
    && segments[2] === 'employees' && WORKSPACE_ID.test(segments[3] ?? '') && ['GET', 'PATCH'].includes(method)) {
    return `/workspaces/${segments[1]}/employees/${segments[3]}`;
  }
  if (segments.length === 5 && segments[0] === 'workspaces' && WORKSPACE_ID.test(segments[1] ?? '')
    && segments[2] === 'employees' && WORKSPACE_ID.test(segments[3] ?? '')
    && ['activate', 'deactivate'].includes(segments[4] ?? '') && method === 'PATCH') {
    return `/workspaces/${segments[1]}/employees/${segments[3]}/${segments[4]}`;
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
