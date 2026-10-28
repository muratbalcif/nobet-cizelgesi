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
  assert.equal(workspaceApiPath(['workspaces', '9f3ea773-ade3-492a-9b1f-930c74683840'], 'DELETE'), null);
  assert.equal(workspaceApiPath(['auth', 'login'], 'POST'), null);
  assert.equal(workspaceApiPath(['workspaces', '..', 'auth', 'login'], 'POST'), null);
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
