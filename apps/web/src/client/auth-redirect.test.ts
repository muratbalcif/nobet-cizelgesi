import assert from 'node:assert/strict';
import test from 'node:test';
import { unauthorizedRedirectTarget } from './auth-redirect';

test('unauthorized protected API responses preserve the current app location for login', () => {
  assert.equal(unauthorizedRedirectTarget(401, '/app', ''), '/login?returnTo=%2Fapp');
  assert.equal(unauthorizedRedirectTarget(401, '/app/workspaces', '?tab=members'), '/login?returnTo=%2Fapp%2Fworkspaces%3Ftab%3Dmembers');
});

test('non-auth errors and public routes do not trigger an auth redirect', () => {
  assert.equal(unauthorizedRedirectTarget(403, '/app', ''), undefined);
  assert.equal(unauthorizedRedirectTarget(401, '/login', ''), undefined);
});
