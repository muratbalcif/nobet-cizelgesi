const { test } = require('node:test');
const assert = require('node:assert/strict');

const baseUrl = process.env.WEB_BASE_URL || 'http://127.0.0.1:3001';

test('web panel reaches the real Nest API and keeps unauthenticated session errors safe', async () => {
  const landing = await fetch(baseUrl);
  assert.equal(landing.status, 200);
  assert.match(landing.headers.get('content-type') || '', /text\/html/);

  const response = await fetch(`${baseUrl}/api/auth/session`, {
    headers: { cookie: `nobet_access=${'d'.repeat(64)}` },
    signal: AbortSignal.timeout(5000),
  });
  const problem = await response.json();
  assert.equal(response.status, 401);
  assert.match(problem.code, /^[A-Z][A-Z0-9_]{0,63}$/);
  assert.equal(typeof problem.correlationId, 'string');
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.doesNotMatch(JSON.stringify(problem), /accessToken|refreshToken|Bearer|d{64}/);
});
