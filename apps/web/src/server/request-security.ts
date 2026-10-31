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
  if (segments.length === 2 && segments[0] === 'workspaces' && segments[1] === 'industries' && method === 'GET') {
    return '/workspaces/industries';
  }
  if (segments.length === 2 && segments[0] === 'workspaces' && WORKSPACE_ID.test(segments[1] ?? '') && method === 'GET') {
    return `/workspaces/${segments[1]}`;
  }
  if (segments.length === 3 && segments[0] === 'workspaces' && WORKSPACE_ID.test(segments[1] ?? '')
    && segments[2] === 'billing' && method === 'GET') {
    return `/workspaces/${segments[1]}/billing`;
  }
  if (segments.length === 3 && segments[0] === 'workspaces' && WORKSPACE_ID.test(segments[1] ?? '')
    && segments[2] === 'dashboard' && method === 'GET') {
    return `/workspaces/${segments[1]}/dashboard`;
  }
  if (segments.length === 4 && segments[0] === 'workspaces' && WORKSPACE_ID.test(segments[1] ?? '')
    && segments[2] === 'schedules' && segments[3] === 'fairness' && method === 'GET') {
    return `/workspaces/${segments[1]}/schedules/fairness`;
  }
  if (segments.length === 3 && segments[0] === 'workspaces' && WORKSPACE_ID.test(segments[1] ?? '')
    && segments[2] === 'schedules' && method === 'POST') {
    return `/workspaces/${segments[1]}/schedules`;
  }
  if (segments.length === 5 && segments[0] === 'workspaces' && WORKSPACE_ID.test(segments[1] ?? '')
    && segments[2] === 'schedules' && WORKSPACE_ID.test(segments[3] ?? '') && segments[4] === 'generate' && method === 'POST') {
    return `/workspaces/${segments[1]}/schedules/${segments[3]}/generate`;
  }
  if (segments.length === 7 && segments[0] === 'workspaces' && WORKSPACE_ID.test(segments[1] ?? '')
    && segments[2] === 'schedules' && WORKSPACE_ID.test(segments[3] ?? '') && segments[4] === 'revisions'
    && WORKSPACE_ID.test(segments[5] ?? '') && segments[6] === 'prepare-shifts' && method === 'POST') {
    return `/workspaces/${segments[1]}/schedules/${segments[3]}/revisions/${segments[5]}/prepare-shifts`;
  }
  if (segments.length === 7 && segments[0] === 'workspaces' && WORKSPACE_ID.test(segments[1] ?? '')
    && segments[2] === 'schedules' && WORKSPACE_ID.test(segments[3] ?? '') && segments[4] === 'revisions'
    && WORKSPACE_ID.test(segments[5] ?? '') && segments[6] === 'transitions' && method === 'POST') {
    return `/workspaces/${segments[1]}/schedules/${segments[3]}/revisions/${segments[5]}/transitions`;
  }
  if (segments.length === 4 && segments[0] === 'workspaces' && WORKSPACE_ID.test(segments[1] ?? '')
    && segments[2] === 'generation-jobs' && WORKSPACE_ID.test(segments[3] ?? '') && method === 'GET') {
    return `/workspaces/${segments[1]}/generation-jobs/${segments[3]}`;
  }
  if (segments.length === 4 && segments[0] === 'workspaces' && WORKSPACE_ID.test(segments[1] ?? '')
    && segments[2] === 'schedules' && segments[3] === 'calendar' && method === 'GET') {
    return `/workspaces/${segments[1]}/schedules/calendar`;
  }
  if (segments.length === 5 && segments[0] === 'workspaces' && WORKSPACE_ID.test(segments[1] ?? '')
    && segments[2] === 'schedules' && segments[3] === 'calendar' && segments[4] === 'clear' && method === 'PATCH') {
    return `/workspaces/${segments[1]}/schedules/calendar/clear`;
  }
  if (segments.length === 5 && segments[0] === 'workspaces' && WORKSPACE_ID.test(segments[1] ?? '')
    && segments[2] === 'schedules' && WORKSPACE_ID.test(segments[3] ?? '') && segments[4] === 'revisions' && method === 'POST') {
    return `/workspaces/${segments[1]}/schedules/${segments[3]}/revisions`;
  }
  if (segments.length === 5 && segments[0] === 'workspaces' && WORKSPACE_ID.test(segments[1] ?? '')
    && segments[2] === 'schedules' && WORKSPACE_ID.test(segments[3] ?? '') && segments[4] === 'revisions' && method === 'GET') {
    return `/workspaces/${segments[1]}/schedules/${segments[3]}/revisions`;
  }
  if (segments.length === 6 && segments[0] === 'workspaces' && WORKSPACE_ID.test(segments[1] ?? '')
    && segments[2] === 'schedules' && WORKSPACE_ID.test(segments[3] ?? '') && segments[4] === 'revisions'
    && segments[5] === 'compare' && method === 'GET') {
    return `/workspaces/${segments[1]}/schedules/${segments[3]}/revisions/compare`;
  }
  if (segments.length === 7 && segments[0] === 'workspaces' && WORKSPACE_ID.test(segments[1] ?? '')
    && segments[2] === 'schedules' && WORKSPACE_ID.test(segments[3] ?? '') && segments[4] === 'revisions'
    && WORKSPACE_ID.test(segments[5] ?? '') && segments[6] === 'published' && method === 'GET') {
    return `/workspaces/${segments[1]}/schedules/${segments[3]}/revisions/${segments[5]}/published`;
  }
  if (segments.length === 8 && segments[0] === 'workspaces' && WORKSPACE_ID.test(segments[1] ?? '')
    && segments[2] === 'schedules' && WORKSPACE_ID.test(segments[3] ?? '') && segments[4] === 'revisions'
    && WORKSPACE_ID.test(segments[5] ?? '') && segments[6] === 'published'
    && ['pdf', 'xlsx'].includes(segments[7] ?? '') && method === 'GET') {
    return `/workspaces/${segments[1]}/schedules/${segments[3]}/revisions/${segments[5]}/published/${segments[7]}`;
  }
  if (segments.length === 7 && segments[0] === 'workspaces' && WORKSPACE_ID.test(segments[1] ?? '')
    && segments[2] === 'schedules' && WORKSPACE_ID.test(segments[3] ?? '') && segments[4] === 'revisions'
    && WORKSPACE_ID.test(segments[5] ?? '') && ['pdf', 'xlsx'].includes(segments[6] ?? '') && method === 'GET') {
    return `/workspaces/${segments[1]}/schedules/${segments[3]}/revisions/${segments[5]}/${segments[6]}`;
  }
  if (segments.length === 7 && segments[0] === 'workspaces' && WORKSPACE_ID.test(segments[1] ?? '')
    && segments[2] === 'schedules' && WORKSPACE_ID.test(segments[3] ?? '') && segments[4] === 'revisions'
    && WORKSPACE_ID.test(segments[5] ?? '') && segments[6] === 'assignments' && method === 'PATCH') {
    return `/workspaces/${segments[1]}/schedules/${segments[3]}/revisions/${segments[5]}/assignments`;
  }
  if (segments.length === 8 && segments[0] === 'workspaces' && WORKSPACE_ID.test(segments[1] ?? '')
    && segments[2] === 'schedules' && WORKSPACE_ID.test(segments[3] ?? '') && segments[4] === 'revisions'
    && WORKSPACE_ID.test(segments[5] ?? '') && segments[6] === 'assignments' && segments[7] === 'clear' && method === 'PATCH') {
    return `/workspaces/${segments[1]}/schedules/${segments[3]}/revisions/${segments[5]}/assignments/clear`;
  }
  if (segments.length === 8 && segments[0] === 'workspaces' && WORKSPACE_ID.test(segments[1] ?? '')
    && segments[2] === 'schedules' && WORKSPACE_ID.test(segments[3] ?? '') && segments[4] === 'revisions'
    && WORKSPACE_ID.test(segments[5] ?? '') && segments[6] === 'shifts' && segments[7] === 'clear' && method === 'PATCH') {
    return `/workspaces/${segments[1]}/schedules/${segments[3]}/revisions/${segments[5]}/shifts/clear`;
  }
  if (segments.length === 3 && segments[0] === 'workspaces' && WORKSPACE_ID.test(segments[1] ?? '')
    && segments[2] === 'departments' && ['GET', 'POST'].includes(method)) {
    return `/workspaces/${segments[1]}/departments`;
  }
  if (segments.length === 3 && segments[0] === 'workspaces' && WORKSPACE_ID.test(segments[1] ?? '')
    && segments[2] === 'job-categories' && ['GET', 'POST'].includes(method)) {
    return `/workspaces/${segments[1]}/job-categories`;
  }
  if (segments.length === 3 && segments[0] === 'workspaces' && WORKSPACE_ID.test(segments[1] ?? '')
    && segments[2] === 'employees' && ['GET', 'POST'].includes(method)) {
    return `/workspaces/${segments[1]}/employees`;
  }
  if (segments.length === 3 && segments[0] === 'workspaces' && WORKSPACE_ID.test(segments[1] ?? '')
    && segments[2] === 'leave-requests' && ['GET', 'POST'].includes(method)) {
    return `/workspaces/${segments[1]}/leave-requests`;
  }
  if (segments.length === 5 && segments[0] === 'workspaces' && WORKSPACE_ID.test(segments[1] ?? '')
    && segments[2] === 'leave-requests' && WORKSPACE_ID.test(segments[3] ?? '') && segments[4] === 'decision' && method === 'PATCH') {
    return `/workspaces/${segments[1]}/leave-requests/${segments[3]}/decision`;
  }
  if (segments.length === 3 && segments[0] === 'workspaces' && WORKSPACE_ID.test(segments[1] ?? '')
    && segments[2] === 'availability' && ['GET', 'POST'].includes(method)) {
    return `/workspaces/${segments[1]}/availability`;
  }
  if (segments.length === 4 && segments[0] === 'workspaces' && WORKSPACE_ID.test(segments[1] ?? '')
    && segments[2] === 'availability' && segments[3] === 'solver-input' && method === 'GET') {
    return `/workspaces/${segments[1]}/availability/solver-input`;
  }
  if (segments.length === 4 && segments[0] === 'workspaces' && WORKSPACE_ID.test(segments[1] ?? '')
    && segments[2] === 'availability' && WORKSPACE_ID.test(segments[3] ?? '') && method === 'DELETE') {
    return `/workspaces/${segments[1]}/availability/${segments[3]}`;
  }
  if (segments.length === 5 && segments[0] === 'workspaces' && WORKSPACE_ID.test(segments[1] ?? '')
    && segments[2] === 'employees' && segments[3] === 'imports' && segments[4] === 'preview' && method === 'POST') {
    return `/workspaces/${segments[1]}/employees/imports/preview`;
  }
  if (segments.length === 4 && segments[0] === 'workspaces' && WORKSPACE_ID.test(segments[1] ?? '')
    && segments[2] === 'employees' && segments[3] === 'imports' && method === 'POST') {
    return `/workspaces/${segments[1]}/employees/imports`;
  }
  if (segments.length === 3 && segments[0] === 'workspaces' && WORKSPACE_ID.test(segments[1] ?? '')
    && segments[2] === 'shift-types' && ['GET', 'POST'].includes(method)) {
    return `/workspaces/${segments[1]}/shift-types`;
  }
  if (segments.length === 4 && segments[0] === 'workspaces' && WORKSPACE_ID.test(segments[1] ?? '')
    && segments[2] === 'shift-types' && WORKSPACE_ID.test(segments[3] ?? '') && method === 'PATCH') {
    return `/workspaces/${segments[1]}/shift-types/${segments[3]}`;
  }
  if (segments.length === 5 && segments[0] === 'workspaces' && WORKSPACE_ID.test(segments[1] ?? '')
    && segments[2] === 'shift-types' && WORKSPACE_ID.test(segments[3] ?? '') && segments[4] === 'active' && method === 'PATCH') {
    return `/workspaces/${segments[1]}/shift-types/${segments[3]}/active`;
  }
  if (segments.length === 4 && segments[0] === 'workspaces' && WORKSPACE_ID.test(segments[1] ?? '')
    && segments[2] === 'shift-needs' && segments[3] === 'rules' && ['GET', 'POST'].includes(method)) {
    return `/workspaces/${segments[1]}/shift-needs/rules`;
  }
  if (segments.length === 5 && segments[0] === 'workspaces' && WORKSPACE_ID.test(segments[1] ?? '')
    && segments[2] === 'shift-needs' && segments[3] === 'rules' && WORKSPACE_ID.test(segments[4] ?? '') && method === 'PATCH') {
    return `/workspaces/${segments[1]}/shift-needs/rules/${segments[4]}`;
  }
  if (segments.length === 5 && segments[0] === 'workspaces' && WORKSPACE_ID.test(segments[1] ?? '')
    && segments[2] === 'shift-needs' && segments[3] === 'rules' && WORKSPACE_ID.test(segments[4] ?? '') && method === 'PATCH') {
    return `/workspaces/${segments[1]}/shift-needs/rules/${segments[4]}`;
  }
  if (segments.length === 6 && segments[0] === 'workspaces' && WORKSPACE_ID.test(segments[1] ?? '')
    && segments[2] === 'shift-needs' && segments[3] === 'rules' && WORKSPACE_ID.test(segments[4] ?? '') && segments[5] === 'active' && method === 'PATCH') {
    return `/workspaces/${segments[1]}/shift-needs/rules/${segments[4]}/active`;
  }
  if (segments.length === 3 && segments[0] === 'workspaces' && WORKSPACE_ID.test(segments[1] ?? '')
    && segments[2] === 'holidays' && ['GET', 'POST'].includes(method)) {
    return `/workspaces/${segments[1]}/holidays`;
  }
  if (segments.length === 4 && segments[0] === 'workspaces' && WORKSPACE_ID.test(segments[1] ?? '')
    && segments[2] === 'holidays' && WORKSPACE_ID.test(segments[3] ?? '') && method === 'PATCH') {
    return `/workspaces/${segments[1]}/holidays/${segments[3]}`;
  }
  if (segments.length === 5 && segments[0] === 'workspaces' && WORKSPACE_ID.test(segments[1] ?? '')
    && segments[2] === 'holidays' && WORKSPACE_ID.test(segments[3] ?? '') && segments[4] === 'active' && method === 'PATCH') {
    return `/workspaces/${segments[1]}/holidays/${segments[3]}/active`;
  }
  if (segments.length === 4 && segments[0] === 'workspaces' && WORKSPACE_ID.test(segments[1] ?? '')
    && segments[2] === 'shift-plan' && segments[3] === 'daily-needs' && method === 'GET') {
    return `/workspaces/${segments[1]}/shift-plan/daily-needs`;
  }
  if (segments.length === 4 && segments[0] === 'workspaces' && WORKSPACE_ID.test(segments[1] ?? '')
    && segments[2] === 'temporary-staffing' && segments[3] === 'people' && ['GET', 'POST'].includes(method)) {
    return `/workspaces/${segments[1]}/temporary-staffing/people`;
  }
  if (segments.length === 3 && segments[0] === 'workspaces' && WORKSPACE_ID.test(segments[1] ?? '')
    && segments[2] === 'rule-profiles' && method === 'GET') {
    return `/workspaces/${segments[1]}/rule-profiles`;
  }
  if (segments.length === 4 && segments[0] === 'workspaces' && WORKSPACE_ID.test(segments[1] ?? '')
    && segments[2] === 'rule-profiles' && segments[3] === 'templates' && method === 'GET') {
    return `/workspaces/${segments[1]}/rule-profiles/templates`;
  }
  if (segments.length === 4 && segments[0] === 'workspaces' && WORKSPACE_ID.test(segments[1] ?? '')
    && segments[2] === 'rule-profiles' && segments[3] === 'versions' && ['GET','POST'].includes(method)) {
    return `/workspaces/${segments[1]}/rule-profiles/versions`;
  }
  if (segments.length === 3 && segments[0] === 'workspaces' && WORKSPACE_ID.test(segments[1] ?? '')
    && segments[2] === 'rule-set' && method === 'GET') {
    return `/workspaces/${segments[1]}/rule-set`;
  }
  if (segments.length === 4 && segments[0] === 'workspaces' && WORKSPACE_ID.test(segments[1] ?? '')
    && segments[2] === 'rule-set' && segments[3] === 'versions' && ['GET', 'POST'].includes(method)) {
    return `/workspaces/${segments[1]}/rule-set/versions`;
  }
  if (segments.length === 6 && segments[0] === 'workspaces' && WORKSPACE_ID.test(segments[1] ?? '')
    && segments[2] === 'temporary-staffing' && segments[3] === 'people' && WORKSPACE_ID.test(segments[4] ?? '')
    && segments[5] === 'requests' && method === 'POST') {
    return `/workspaces/${segments[1]}/temporary-staffing/people/${segments[4]}/requests`;
  }
  if (segments.length === 6 && segments[0] === 'workspaces' && WORKSPACE_ID.test(segments[1] ?? '')
    && segments[2] === 'temporary-staffing' && segments[3] === 'requests' && WORKSPACE_ID.test(segments[4] ?? '')
    && ['confirm', 'cancel'].includes(segments[5] ?? '') && method === 'POST') {
    return `/workspaces/${segments[1]}/temporary-staffing/requests/${segments[4]}/${segments[5]}`;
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
