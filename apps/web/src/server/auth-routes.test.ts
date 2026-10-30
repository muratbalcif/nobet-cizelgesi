import assert from 'node:assert/strict';
import test from 'node:test';
import { firebaseSessionRoute, loginRoute, logoutRoute } from './auth-routes';

test('firebaseSessionRoute exchanges an ID token for HttpOnly app cookies and never returns credentials', async () => {
  const idToken = 'firebase-id-token'.padEnd(140, 'x');
  const previousBase = process.env.API_INTERNAL_BASE_URL;
  const previousFetch = globalThis.fetch;
  process.env.API_INTERNAL_BASE_URL = 'https://api.example.test/v1';
  let sentBody = '';
  globalThis.fetch = async (_input, init) => {
    sentBody = typeof init?.body === 'string' ? init.body : '';
    return Response.json({
      accessToken: 'a'.repeat(64),
      refreshToken: 'b'.repeat(64),
      tokenType: 'Bearer',
      expiresAt: '2026-10-30T12:15:00.000Z',
      refreshExpiresAt: '2026-11-29T12:00:00.000Z',
    });
  };

  try {
    const response = await firebaseSessionRoute(new Request('http://localhost:3001/api/auth/firebase/session', {
      method: 'POST',
      headers: { origin: 'http://localhost:3001', 'content-type': 'application/json' },
      body: JSON.stringify({ idToken }),
    }));
    assert.equal(response.status, 200);
    const responseBody = await response.text();
    assert.deepEqual(JSON.parse(responseBody), { success: true });
    assert.deepEqual(JSON.parse(sentBody), { idToken });
    const cookie = response.headers.get('set-cookie') ?? '';
    assert.match(cookie, /nobet_access=/);
    assert.match(cookie, /nobet_refresh=/);
    assert.match(cookie, /HttpOnly/i);
    assert.doesNotMatch(cookie, /firebase-id-token/);
    assert.doesNotMatch(responseBody, /accessToken|refreshToken|firebase-id-token/);
  } finally {
    globalThis.fetch = previousFetch;
    if (previousBase === undefined) delete process.env.API_INTERNAL_BASE_URL;
    else process.env.API_INTERNAL_BASE_URL = previousBase;
  }
});

test('firebaseSessionRoute rejects cross-origin requests before forwarding an ID token', async () => {
  const previousFetch = globalThis.fetch;
  let called = false;
  globalThis.fetch = async () => { called = true; return Response.json({}); };
  try {
    const response = await firebaseSessionRoute(new Request('http://localhost:3001/api/auth/firebase/session', {
      method: 'POST',
      headers: { origin: 'https://attacker.example', 'content-type': 'application/json' },
      body: JSON.stringify({ idToken: 'secret-token' }),
    }));
    assert.equal(response.status, 403);
    assert.equal(called, false);
    assert.doesNotMatch(await response.text(), /secret-token/);
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test('loginRoute stores credentials in HttpOnly cookies without returning tokens', async () => {
  const previousBase = process.env.API_INTERNAL_BASE_URL;
  const previousFetch = globalThis.fetch;
  process.env.API_INTERNAL_BASE_URL = 'https://api.example.test/v1';
  globalThis.fetch = async () => Response.json({
    accessToken: 'a'.repeat(64),
    refreshToken: 'b'.repeat(64),
    tokenType: 'Bearer',
    expiresAt: '2026-10-29T12:15:00.000Z',
    refreshExpiresAt: '2026-11-28T12:00:00.000Z',
  });

  try {
    const response = await loginRoute(new Request('http://localhost:3001/api/auth/login', {
      method: 'POST',
      headers: { origin: 'http://localhost:3001', 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'manager@example.test', password: 'valid-password-123' }),
    }));
    const body = await response.json();
    const setCookie = response.headers.get('set-cookie') ?? '';
    assert.equal(response.status, 200, JSON.stringify(body));
    assert.deepEqual(body, { success: true });
    assert.doesNotMatch(JSON.stringify(body), /accessToken|refreshToken/);
    assert.match(setCookie, /nobet_access=/);
    assert.match(setCookie, /nobet_refresh=/);
    assert.match(setCookie, /HttpOnly/i);
    assert.match(setCookie, /SameSite=Lax/i);
  } finally {
    globalThis.fetch = previousFetch;
    if (previousBase === undefined) delete process.env.API_INTERNAL_BASE_URL;
    else process.env.API_INTERNAL_BASE_URL = previousBase;
  }
});

test('loginRoute rejects a cross-origin mutation before contacting the API', async () => {
  const previousFetch = globalThis.fetch;
  let called = false;
  globalThis.fetch = async () => {
    called = true;
    return Response.json({});
  };

  try {
    const response = await loginRoute(new Request('http://localhost:3001/api/auth/login', {
      method: 'POST',
      headers: { origin: 'https://attacker.example', 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'manager@example.test', password: 'secret' }),
    }));
    assert.equal(response.status, 403);
    assert.equal(called, false);
    assert.doesNotMatch(await response.text(), /secret/);
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test('logoutRoute revokes by refresh token even when the access token may have expired', async () => {
  const previousBase = process.env.API_INTERNAL_BASE_URL;
  const previousFetch = globalThis.fetch;
  process.env.API_INTERNAL_BASE_URL = 'https://api.example.test/v1';
  let authorization: string | null = null;
  let body = '';
  globalThis.fetch = async (_input, init) => {
    authorization = new Headers(init?.headers).get('authorization');
    body = typeof init?.body === 'string' ? init.body : '';
    return Response.json({ success: true });
  };

  try {
    const response = await logoutRoute(new Request('http://localhost:3001/api/auth/logout', {
      method: 'POST',
      headers: {
        origin: 'http://localhost:3001',
        cookie: `nobet_access=${'a'.repeat(64)}; nobet_refresh=${'b'.repeat(64)}`,
      },
    }));
    assert.equal(response.status, 200);
    assert.equal(authorization, null);
    assert.deepEqual(JSON.parse(body), { refreshToken: 'b'.repeat(64) });
    assert.match(response.headers.get('set-cookie') ?? '', /Max-Age=0/);
  } finally {
    globalThis.fetch = previousFetch;
    if (previousBase === undefined) delete process.env.API_INTERNAL_BASE_URL;
    else process.env.API_INTERNAL_BASE_URL = previousBase;
  }
});
