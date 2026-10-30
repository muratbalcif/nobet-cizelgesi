const baseUrl = process.env.STAGING_BASE_URL;
const basicUser = process.env.STAGING_BASIC_AUTH_USER ?? '';
const basicPassword = process.env.STAGING_BASIC_AUTH_PASSWORD ?? '';
const email = process.env.STAGING_SEED_EMAIL ?? '';
const password = process.env.STAGING_SEED_PASSWORD ?? '';
const allowHttp = process.env.ALLOW_HTTP_STAGING_SMOKE === 'true';

if (!baseUrl || !basicUser || !basicPassword || !email.endsWith('.invalid') || password.length < 20) {
  throw new Error('Provide staging URL, Basic Auth credentials and synthetic .invalid seed credentials.');
}
const origin = new URL(baseUrl);
if (origin.protocol !== 'https:' && !allowHttp) throw new Error('Staging smoke requires HTTPS.');

const basic = `Basic ${Buffer.from(`${basicUser}:${basicPassword}`).toString('base64')}`;
const request = async (path, init = {}) => fetch(new URL(path, origin), {
  ...init,
  headers: { authorization: basic, ...(init.headers ?? {}) },
  redirect: 'manual',
});
const requireStatus = (response, expected, name) => {
  if (response.status !== expected) throw new Error(`${name} expected HTTP ${expected}, got ${response.status}.`);
};

const protectedProbe = await fetch(new URL('/api/health', origin), { redirect: 'manual' });
requireStatus(protectedProbe, 401, 'Unauthenticated staging ingress');

const health = await request('/api/health');
requireStatus(health, 200, 'Web health');
if ((await health.json()).status !== 'ok') throw new Error('Web health payload invalid.');
if (!/noindex/i.test(health.headers.get('x-robots-tag') ?? '')) throw new Error('Staging noindex header missing.');

const login = await request('/api/auth/login', {
  method: 'POST',
  headers: { origin: origin.origin, 'content-type': 'application/json' },
  body: JSON.stringify({ email, password }),
});
requireStatus(login, 200, 'Synthetic owner login');
const cookieHeaders = login.headers.getSetCookie?.() ?? [];
const cookies = cookieHeaders.map((value) => value.split(';', 1)[0]).join('; ');
if (!cookies.includes('nobet_access=') || !cookies.includes('nobet_refresh=')) throw new Error('Session cookies were not issued.');

const session = await request('/api/auth/session', { headers: { cookie: cookies } });
requireStatus(session, 200, 'Session and workspace membership');
const sessionBody = await session.json();
const workspace = sessionBody.workspaces?.find((candidate) => candidate.name === 'Sentetik Staging Kurumu');
if (!workspace) throw new Error('Synthetic staging workspace is missing.');

const staff = await request(`/api/backend/workspaces/${workspace.id}/employees`, { headers: { cookie: cookies } });
requireStatus(staff, 200, 'Workspace-scoped synthetic personnel read');
const staffText = await staff.text();
if (!staffText.includes('Demo Personel')) throw new Error('Synthetic personnel were not returned.');

const shifts = await request(`/api/backend/workspaces/${workspace.id}/shift-types`, { headers: { cookie: cookies } });
requireStatus(shifts, 200, 'Synthetic shift types');
const shiftTypes = await shifts.json();
if (!Array.isArray(shiftTypes) || shiftTypes.length < 2) throw new Error('Synthetic shift types are missing.');

const needs = await request(`/api/backend/workspaces/${workspace.id}/shift-needs/rules`, { headers: { cookie: cookies } });
requireStatus(needs, 200, 'Synthetic shift needs');
const shiftNeeds = await needs.json();
if (!Array.isArray(shiftNeeds) || shiftNeeds.length < 6) throw new Error('Synthetic weekday/weekend/holiday shift needs are missing.');

const ruleSet = await request(`/api/backend/workspaces/${workspace.id}/rule-set`, { headers: { cookie: cookies } });
requireStatus(ruleSet, 200, 'Synthetic immutable rule set');
const ruleSetBody = await ruleSet.json();
if (!/^[a-f0-9]{64}$/i.test(ruleSetBody.current?.checksum ?? '')) throw new Error('Synthetic rule-set checksum is missing or invalid.');

const foreign = await request('/api/backend/workspaces/00000000-0000-4000-8000-000000000001/employees', { headers: { cookie: cookies } });
if (foreign.status < 400) throw new Error('Cross-workspace smoke request unexpectedly succeeded.');

console.log(JSON.stringify({ status: 'passed', checks: ['ingress-auth', 'web-health', 'noindex', 'synthetic-login', 'workspace-membership', 'personnel-read', 'shift-types', 'shift-needs', 'ruleset-checksum', 'cross-workspace-denied'] }));
