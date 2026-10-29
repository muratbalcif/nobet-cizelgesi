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

test('workforce proxy allows only the two tenant import POST endpoints', () => {
  const workspace = '9f3ea773-ade3-492a-9b1f-930c74683840';
  assert.equal(workspaceApiPath(['workspaces', workspace, 'employees', 'imports', 'preview'], 'POST'), `/workspaces/${workspace}/employees/imports/preview`);
  assert.equal(workspaceApiPath(['workspaces', workspace, 'employees', 'imports'], 'POST'), `/workspaces/${workspace}/employees/imports`);
  assert.equal(workspaceApiPath(['workspaces', workspace, 'employees', 'imports'], 'GET'), null);
  assert.equal(workspaceApiPath(['workspaces', workspace, 'employees', 'imports', 'preview'], 'PATCH'), null);
  assert.equal(workspaceApiPath(['workspaces', '..', 'employees', 'imports'], 'POST'), null);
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
