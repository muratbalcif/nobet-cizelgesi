import assert from 'node:assert/strict';
import test from 'node:test';
import { filteredApiHeaders, isSameOriginMutation, workspaceApiPath } from './request-security';

test('mutations require a valid same-origin Origin header', () => {
  assert.equal(isSameOriginMutation(new Request('http://localhost:3001/api/auth/login', {
    method: 'POST', headers: { origin: 'http://localhost:3001' },
  })), true);
  assert.equal(isSameOriginMutation(new Request('http://localhost:3001/api/auth/login', {
    method: 'POST', headers: { origin: 'https://attacker.example' },
  })), false);
  assert.equal(isSameOriginMutation(new Request('http://localhost:3001/api/auth/login', { method: 'POST' })), false);
  assert.equal(isSameOriginMutation(new Request('http://localhost:3001/api/auth/login', {
    method: 'POST', headers: { origin: 'not a url' },
  })), false);
  assert.equal(isSameOriginMutation(new Request('http://localhost:3001/api/auth/login', {
    method: 'POST', headers: { origin: 'http://localhost:3001/untrusted-path' },
  })), false);
});

test('same-origin validation uses the external host when Next rewrites its internal request URL', () => {
  assert.equal(isSameOriginMutation(new Request('http://localhost:3001/api/auth/login', {
    method: 'POST',
    headers: { host: '127.0.0.1:3001', origin: 'http://127.0.0.1:3001' },
  })), true);
});

test('workspace proxy allowlist excludes auth and unsupported mutation routes', () => {
  assert.equal(workspaceApiPath(['workspaces'], 'GET'), '/workspaces');
  assert.equal(workspaceApiPath(['workspaces'], 'POST'), '/workspaces');
  assert.equal(workspaceApiPath(['workspaces', '9f3ea773-ade3-492a-9b1f-930c74683840'], 'GET'), '/workspaces/9f3ea773-ade3-492a-9b1f-930c74683840');
  assert.equal(workspaceApiPath(['workspaces', '9f3ea773-ade3-492a-9b1f-930c74683840', 'dashboard'], 'GET'), '/workspaces/9f3ea773-ade3-492a-9b1f-930c74683840/dashboard');
  assert.equal(workspaceApiPath(['workspaces', '9f3ea773-ade3-492a-9b1f-930c74683840', 'dashboard'], 'POST'), null);
  assert.equal(workspaceApiPath(['workspaces', '9f3ea773-ade3-492a-9b1f-930c74683840'], 'DELETE'), null);
  assert.equal(workspaceApiPath(['auth', 'login'], 'POST'), null);
  assert.equal(workspaceApiPath(['workspaces', '..', 'auth', 'login'], 'POST'), null);
});

test('workforce proxy allows only tenant employee reads and POST/PATCH actions', () => {
  const workspace = '9f3ea773-ade3-492a-9b1f-930c74683840';
  const employee = '43f6c639-3df6-477b-9f58-4e4fd61c53cf';
  assert.equal(workspaceApiPath(['workspaces', workspace, 'employees'], 'GET'), `/workspaces/${workspace}/employees`);
  assert.equal(workspaceApiPath(['workspaces', workspace, 'employees'], 'POST'), `/workspaces/${workspace}/employees`);
  assert.equal(workspaceApiPath(['workspaces', workspace, 'employees', employee], 'GET'), `/workspaces/${workspace}/employees/${employee}`);
  assert.equal(workspaceApiPath(['workspaces', workspace, 'employees', employee], 'PATCH'), `/workspaces/${workspace}/employees/${employee}`);
  for (const action of ['activate', 'deactivate']) {
    assert.equal(workspaceApiPath(['workspaces', workspace, 'employees', employee, action], 'PATCH'), `/workspaces/${workspace}/employees/${employee}/${action}`);
    assert.equal(workspaceApiPath(['workspaces', workspace, 'employees', employee, action], 'POST'), null);
  }
  assert.equal(workspaceApiPath(['workspaces', workspace, 'employees'], 'DELETE'), null);
  assert.equal(workspaceApiPath(['workspaces', workspace, 'employees', employee], 'DELETE'), null);
  assert.equal(workspaceApiPath(['workspaces', workspace, 'employees', employee, 'export'], 'GET'), null);
  assert.equal(workspaceApiPath(['workspaces', '..', 'employees'], 'POST'), null);
});

test('job category proxy forwards the failing workspace scoped GET route', () => {
  const workspace = '20050c8b-08a1-4500-a975-e26c3a772352';
  assert.equal(workspaceApiPath(['workspaces', workspace, 'job-categories'], 'GET'), `/workspaces/${workspace}/job-categories`);
  assert.equal(workspaceApiPath(['workspaces', workspace, 'job-categories'], 'POST'), `/workspaces/${workspace}/job-categories`);
  assert.equal(workspaceApiPath(['workspaces', workspace, 'job-categories'], 'PATCH'), null);
  assert.equal(workspaceApiPath(['workspaces', 'invalid', 'job-categories'], 'GET'), null);
});

test('workforce proxy allows only the two tenant import POST endpoints', () => {
  const workspace = '9f3ea773-ade3-492a-9b1f-930c74683840';
  assert.equal(workspaceApiPath(['workspaces', workspace, 'employees', 'imports', 'preview'], 'POST'), `/workspaces/${workspace}/employees/imports/preview`);
  assert.equal(workspaceApiPath(['workspaces', workspace, 'employees', 'imports'], 'POST'), `/workspaces/${workspace}/employees/imports`);
  assert.equal(workspaceApiPath(['workspaces', workspace, 'employees', 'imports'], 'GET'), null);
  assert.equal(workspaceApiPath(['workspaces', workspace, 'employees', 'imports', 'preview'], 'PATCH'), null);
  assert.equal(workspaceApiPath(['workspaces', '..', 'employees', 'imports'], 'POST'), null);
});

test('availability proxy allows only scoped leave and availability routes with intended methods', () => {
  const workspace = '9f3ea773-ade3-492a-9b1f-930c74683840';
  const leave = '43f6c639-3df6-477b-9f58-4e4fd61c53cf';
  const availability = '53f6c639-3df6-477b-9f58-4e4fd61c53cf';
  assert.equal(workspaceApiPath(['workspaces', workspace, 'leave-requests'], 'GET'), `/workspaces/${workspace}/leave-requests`);
  assert.equal(workspaceApiPath(['workspaces', workspace, 'leave-requests'], 'POST'), `/workspaces/${workspace}/leave-requests`);
  assert.equal(workspaceApiPath(['workspaces', workspace, 'leave-requests', leave, 'decision'], 'PATCH'), `/workspaces/${workspace}/leave-requests/${leave}/decision`);
  assert.equal(workspaceApiPath(['workspaces', workspace, 'availability'], 'GET'), `/workspaces/${workspace}/availability`);
  assert.equal(workspaceApiPath(['workspaces', workspace, 'availability'], 'POST'), `/workspaces/${workspace}/availability`);
  assert.equal(workspaceApiPath(['workspaces', workspace, 'availability', 'solver-input'], 'GET'), `/workspaces/${workspace}/availability/solver-input`);
  assert.equal(workspaceApiPath(['workspaces', workspace, 'availability', availability], 'DELETE'), `/workspaces/${workspace}/availability/${availability}`);
  assert.equal(workspaceApiPath(['workspaces', workspace, 'availability', availability], 'PATCH'), null);
  assert.equal(workspaceApiPath(['workspaces', workspace, 'availability', 'export'], 'GET'), null);
  assert.equal(workspaceApiPath(['workspaces', '..', 'availability'], 'GET'), null);
});

test('shift planning proxy forwards only tenant-scoped catalog, rule, holiday and daily-needs paths', () => {
  const workspace = '9f3ea773-ade3-492a-9b1f-930c74683840';
  const type = '43f6c639-3df6-477b-9f58-4e4fd61c53cf';
  const rule = '53f6c639-3df6-477b-9f58-4e4fd61c53cf';
  assert.equal(workspaceApiPath(['workspaces', workspace, 'shift-types'], 'GET'), `/workspaces/${workspace}/shift-types`);
  assert.equal(workspaceApiPath(['workspaces', workspace, 'shift-types'], 'POST'), `/workspaces/${workspace}/shift-types`);
  assert.equal(workspaceApiPath(['workspaces', workspace, 'shift-types', type], 'PATCH'), `/workspaces/${workspace}/shift-types/${type}`);
  assert.equal(workspaceApiPath(['workspaces', workspace, 'shift-types', type, 'active'], 'PATCH'), `/workspaces/${workspace}/shift-types/${type}/active`);
  assert.equal(workspaceApiPath(['workspaces', workspace, 'shift-needs', 'rules'], 'GET'), `/workspaces/${workspace}/shift-needs/rules`);
  assert.equal(workspaceApiPath(['workspaces', workspace, 'shift-needs', 'rules'], 'POST'), `/workspaces/${workspace}/shift-needs/rules`);
  assert.equal(workspaceApiPath(['workspaces', workspace, 'shift-needs', 'rules', rule], 'PATCH'), `/workspaces/${workspace}/shift-needs/rules/${rule}`);
  assert.equal(workspaceApiPath(['workspaces', workspace, 'shift-needs', 'rules', rule, 'active'], 'PATCH'), `/workspaces/${workspace}/shift-needs/rules/${rule}/active`);
  assert.equal(workspaceApiPath(['workspaces', workspace, 'holidays'], 'GET'), `/workspaces/${workspace}/holidays`);
  assert.equal(workspaceApiPath(['workspaces', workspace, 'holidays'], 'POST'), `/workspaces/${workspace}/holidays`);
  assert.equal(workspaceApiPath(['workspaces', workspace, 'holidays', rule], 'PATCH'), `/workspaces/${workspace}/holidays/${rule}`);
  assert.equal(workspaceApiPath(['workspaces', workspace, 'holidays', rule, 'active'], 'PATCH'), `/workspaces/${workspace}/holidays/${rule}/active`);
  assert.equal(workspaceApiPath(['workspaces', workspace, 'shift-plan', 'daily-needs'], 'GET'), `/workspaces/${workspace}/shift-plan/daily-needs`);
  assert.equal(workspaceApiPath(['workspaces', workspace, 'shift-plan', 'daily-needs'], 'POST'), null);
  assert.equal(workspaceApiPath(['workspaces', '..', 'shift-types'], 'POST'), null);
  assert.equal(workspaceApiPath(['workspaces', workspace, 'shift-types', 'not-a-uuid'], 'PATCH'), null);
  assert.equal(workspaceApiPath(['workspaces', workspace, 'shift-needs', 'rules', rule], 'DELETE'), null);
});

test('temporary staffing proxy forwards only scoped person and request routes', () => {
  const workspace = '9f3ea773-ade3-492a-9b1f-930c74683840';
  const person = '43f6c639-3df6-477b-9f58-4e4fd61c53cf';
  const request = '53f6c639-3df6-477b-9f58-4e4fd61c53cf';
  assert.equal(workspaceApiPath(['workspaces', workspace, 'temporary-staffing', 'people'], 'GET'), `/workspaces/${workspace}/temporary-staffing/people`);
  assert.equal(workspaceApiPath(['workspaces', workspace, 'temporary-staffing', 'people'], 'POST'), `/workspaces/${workspace}/temporary-staffing/people`);
  assert.equal(workspaceApiPath(['workspaces', workspace, 'temporary-staffing', 'people', person, 'requests'], 'POST'), `/workspaces/${workspace}/temporary-staffing/people/${person}/requests`);
  for (const action of ['confirm', 'cancel']) {
    assert.equal(workspaceApiPath(['workspaces', workspace, 'temporary-staffing', 'requests', request, action], 'POST'), `/workspaces/${workspace}/temporary-staffing/requests/${request}/${action}`);
    assert.equal(workspaceApiPath(['workspaces', workspace, 'temporary-staffing', 'requests', request, action], 'GET'), null);
  }
  assert.equal(workspaceApiPath(['workspaces', workspace, 'temporary-staffing', 'requests', 'not-a-uuid', 'confirm'], 'POST'), null);
  assert.equal(workspaceApiPath(['workspaces', '..', 'temporary-staffing', 'people'], 'GET'), null);
  assert.equal(workspaceApiPath(['workspaces', workspace, 'temporary-staffing', 'people', person, 'requests'], 'PATCH'), null);
  assert.equal(workspaceApiPath(['workspaces', workspace, 'temporary-staffing', 'people', 'export'], 'GET'), null);
});

test('schedule editor proxy allows only assignment PATCH and revision fork POST routes', () => {
  const workspace = '9f3ea773-ade3-492a-9b1f-930c74683840';
  const schedule = '43f6c639-3df6-477b-9f58-4e4fd61c53cf';
  const revision = '53f6c639-3df6-477b-9f58-4e4fd61c53cf';
  assert.equal(workspaceApiPath(['workspaces', workspace, 'schedules', schedule, 'revisions', revision, 'assignments'], 'PATCH'),
    `/workspaces/${workspace}/schedules/${schedule}/revisions/${revision}/assignments`);
  assert.equal(workspaceApiPath(['workspaces', workspace, 'schedules', schedule, 'revisions'], 'POST'),
    `/workspaces/${workspace}/schedules/${schedule}/revisions`);
  assert.equal(workspaceApiPath(['workspaces', workspace, 'schedules', schedule, 'revisions'], 'GET'),
    `/workspaces/${workspace}/schedules/${schedule}/revisions`);
  assert.equal(workspaceApiPath(['workspaces', workspace, 'schedules', schedule, 'revisions', 'compare'], 'GET'),
    `/workspaces/${workspace}/schedules/${schedule}/revisions/compare`);
  assert.equal(workspaceApiPath(['workspaces', workspace, 'schedules', schedule, 'revisions', revision, 'assignments'], 'GET'), null);
  assert.equal(workspaceApiPath(['workspaces', workspace, 'schedules', 'not-a-uuid', 'revisions', revision, 'assignments'], 'PATCH'), null);
  assert.equal(workspaceApiPath(['workspaces', workspace, 'schedules', schedule, 'revisions', 'not-a-uuid', 'assignments'], 'PATCH'), null);
  assert.equal(workspaceApiPath(['workspaces', workspace, 'schedules', schedule, 'revisions', revision, 'assignments', 'extra'], 'PATCH'), null);
  assert.equal(workspaceApiPath(['workspaces', '..', 'schedules', schedule, 'revisions'], 'POST'), null);
  assert.equal(isSameOriginMutation(new Request('http://localhost:3001/api/backend/workspaces/schedules', {
    method: 'PATCH', headers: { origin: 'https://attacker.example' },
  })), false);
});

test('schedule generation proxy allows only tenant-scoped create, prepare, generate, status and ready routes', () => {
  const workspace = '9f3ea773-ade3-492a-9b1f-930c74683840';
  const schedule = '43f6c639-3df6-477b-9f58-4e4fd61c53cf';
  const revision = '53f6c639-3df6-477b-9f58-4e4fd61c53cf';
  const job = '63f6c639-3df6-477b-9f58-4e4fd61c53cf';
  assert.equal(workspaceApiPath(['workspaces', workspace, 'schedules'], 'POST'), `/workspaces/${workspace}/schedules`);
  assert.equal(workspaceApiPath(['workspaces', workspace, 'schedules', schedule, 'revisions', revision, 'prepare-shifts'], 'POST'),
    `/workspaces/${workspace}/schedules/${schedule}/revisions/${revision}/prepare-shifts`);
  assert.equal(workspaceApiPath(['workspaces', workspace, 'schedules', schedule, 'generate'], 'POST'), `/workspaces/${workspace}/schedules/${schedule}/generate`);
  assert.equal(workspaceApiPath(['workspaces', workspace, 'generation-jobs', job], 'GET'), `/workspaces/${workspace}/generation-jobs/${job}`);
  assert.equal(workspaceApiPath(['workspaces', workspace, 'schedules', schedule, 'revisions', revision, 'transitions'], 'POST'),
    `/workspaces/${workspace}/schedules/${schedule}/revisions/${revision}/transitions`);
  assert.equal(workspaceApiPath(['workspaces', workspace, 'schedules', schedule, 'generate'], 'GET'), null);
  assert.equal(workspaceApiPath(['workspaces', workspace, 'generation-jobs', job], 'POST'), null);
  assert.equal(workspaceApiPath(['workspaces', workspace, 'schedules', schedule, 'revisions', 'invalid', 'prepare-shifts'], 'POST'), null);
  assert.equal(workspaceApiPath(['workspaces', workspace, 'schedules', schedule, 'revisions', revision, 'transitions', 'extra'], 'POST'), null);
});

test('schedule PDF proxy allows only an explicit workspace, schedule and revision UUID GET route', () => {
  const workspace = '9f3ea773-ade3-492a-9b1f-930c74683840';
  const schedule = '43f6c639-3df6-477b-9f58-4e4fd61c53cf';
  const revision = '53f6c639-3df6-477b-9f58-4e4fd61c53cf';
  const path = ['workspaces', workspace, 'schedules', schedule, 'revisions', revision, 'pdf'];
  assert.equal(workspaceApiPath(path, 'GET'), `/workspaces/${workspace}/schedules/${schedule}/revisions/${revision}/pdf`);
  assert.equal(workspaceApiPath(path, 'POST'), null);
  assert.equal(workspaceApiPath(['workspaces', workspace, 'schedules', schedule, 'revisions', 'latest', 'pdf'], 'GET'), null);
  assert.equal(workspaceApiPath(['workspaces', workspace, 'schedules', 'not-a-uuid', 'revisions', revision, 'pdf'], 'GET'), null);
});

test('schedule XLSX proxy allows only an explicit workspace, schedule and revision UUID GET route', () => {
  const workspace = '9f3ea773-ade3-492a-9b1f-930c74683840';
  const schedule = '43f6c639-3df6-477b-9f58-4e4fd61c53cf';
  const revision = '53f6c639-3df6-477b-9f58-4e4fd61c53cf';
  const path = ['workspaces', workspace, 'schedules', schedule, 'revisions', revision, 'xlsx'];
  assert.equal(workspaceApiPath(path, 'GET'), `/workspaces/${workspace}/schedules/${schedule}/revisions/${revision}/xlsx`);
  assert.equal(workspaceApiPath(path, 'POST'), null);
  assert.equal(workspaceApiPath(['workspaces', workspace, 'schedules', schedule, 'revisions', 'latest', 'xlsx'], 'GET'), null);
  assert.equal(workspaceApiPath(['workspaces', workspace, 'schedules', 'not-a-uuid', 'revisions', revision, 'xlsx'], 'GET'), null);
});

test('policy proxy forwards only current/history reads and append-version POST for a valid workspace', () => {
  const workspace = '9f3ea773-ade3-492a-9b1f-930c74683840';
  const version = '43f6c639-3df6-477b-9f58-4e4fd61c53cf';
  assert.equal(workspaceApiPath(['workspaces', workspace, 'rule-set'], 'GET'), `/workspaces/${workspace}/rule-set`);
  assert.equal(workspaceApiPath(['workspaces', workspace, 'rule-set', 'versions'], 'GET'), `/workspaces/${workspace}/rule-set/versions`);
  assert.equal(workspaceApiPath(['workspaces', workspace, 'rule-set', 'versions'], 'POST'), `/workspaces/${workspace}/rule-set/versions`);
  assert.equal(workspaceApiPath(['workspaces', workspace, 'rule-set'], 'POST'), null);
  assert.equal(workspaceApiPath(['workspaces', workspace, 'rule-set', 'versions'], 'PATCH'), null);
  assert.equal(workspaceApiPath(['workspaces', workspace, 'rule-set', 'versions', version], 'GET'), null);
  assert.equal(workspaceApiPath(['workspaces', workspace, 'rule-set', 'versions', version], 'DELETE'), null);
  assert.equal(workspaceApiPath(['workspaces', 'not-a-uuid', 'rule-set'], 'GET'), null);
  assert.equal(workspaceApiPath(['workspaces', workspace, 'rule-set', 'versions', 'export'], 'POST'), null);
  assert.equal(workspaceApiPath(['workspaces', '..', 'rule-set', 'versions'], 'POST'), null);
});

test('schedule calendar proxy allows only the workspace-scoped GET route', () => {
  const workspace = '9f3ea773-ade3-492a-9b1f-930c74683840';
  assert.equal(workspaceApiPath(['workspaces', workspace, 'schedules', 'calendar'], 'GET'), `/workspaces/${workspace}/schedules/calendar`);
  for (const method of ['POST', 'PATCH', 'DELETE']) {
    assert.equal(workspaceApiPath(['workspaces', workspace, 'schedules', 'calendar'], method), null);
  }
  assert.equal(workspaceApiPath(['workspaces', 'invalid', 'schedules', 'calendar'], 'GET'), null);
  assert.equal(workspaceApiPath(['workspaces', workspace, 'schedules', 'calendar', 'export'], 'GET'), null);
  assert.equal(workspaceApiPath(['workspaces', workspace, 'schedules', 'calendar'], 'HEAD'), null);
});

test('proxy forwards content metadata but never browser authorization or cookie headers', () => {
  const headers = filteredApiHeaders(new Headers({
    accept: 'application/json',
    authorization: 'Bearer browser-token',
    cookie: 'nobet_access=browser-token',
    'content-type': 'application/json',
    host: 'attacker.example',
  }));

  assert.equal(headers.get('accept'), 'application/json');
  assert.equal(headers.get('content-type'), 'application/json');
  assert.equal(headers.has('authorization'), false);
  assert.equal(headers.has('cookie'), false);
  assert.equal(headers.has('host'), false);
});

test('billing proxy permits only tenant-scoped subscription read, never browser-side mutations', () => {
  const workspace = '9f3ea773-ade3-492a-9b1f-930c74683840';
  assert.equal(workspaceApiPath(['workspaces', workspace, 'billing'], 'GET'), `/workspaces/${workspace}/billing`);
  for (const method of ['POST', 'PATCH', 'DELETE']) {
    assert.equal(workspaceApiPath(['workspaces', workspace, 'billing'], method), null);
  }
  assert.equal(workspaceApiPath(['workspaces', '..', 'billing'], 'GET'), null);
});

test('GP-04 generic rule-profile proxy allows only documented tenant methods',()=>{
  const id='9f3ea773-ade3-492a-9b1f-930c74683840';
  assert.equal(workspaceApiPath(['workspaces',id,'rule-profiles'],'GET'),`/workspaces/${id}/rule-profiles`);
  assert.equal(workspaceApiPath(['workspaces',id,'rule-profiles','templates'],'GET'),`/workspaces/${id}/rule-profiles/templates`);
  assert.equal(workspaceApiPath(['workspaces',id,'rule-profiles','versions'],'GET'),`/workspaces/${id}/rule-profiles/versions`);
  assert.equal(workspaceApiPath(['workspaces',id,'rule-profiles','versions'],'POST'),`/workspaces/${id}/rule-profiles/versions`);
  for(const method of ['DELETE','PATCH','PUT']) {
    assert.equal(workspaceApiPath(['workspaces',id,'rule-profiles','versions'],method),null);
  }
  assert.equal(workspaceApiPath(['workspaces','..','rule-profiles','versions'],'POST'),null);
});

test('additional tenant department endpoints require a UUID and only allow GET/POST',()=>{
  const id='9f3ea773-ade3-492a-9b1f-930c74683840';
  assert.equal(workspaceApiPath(['workspaces',id,'departments'],'GET'),`/workspaces/${id}/departments`);
  assert.equal(workspaceApiPath(['workspaces',id,'departments'],'POST'),`/workspaces/${id}/departments`);
  assert.equal(workspaceApiPath(['workspaces',id,'departments'],'DELETE'),null);
  assert.equal(workspaceApiPath(['workspaces',id,'departments'],'PATCH'),null);
  assert.equal(workspaceApiPath(['workspaces','not-a-uuid','departments'],'POST'),null);
});
