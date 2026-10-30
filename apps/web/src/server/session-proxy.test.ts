import assert from 'node:assert/strict';
import test from 'node:test';
import { fetchWithSessionRefresh } from './session-proxy';

test('workspace request rotates a refresh token once and retries with the new access token', async () => {
  const previousBase = process.env.API_INTERNAL_BASE_URL;
  const previousFetch = globalThis.fetch;
  process.env.API_INTERNAL_BASE_URL = 'https://api.example.test/v1';
  const calls: Array<{ url: string; authorization: string | null; body: string | undefined; requestId: string | null; correlationId: string | null }> = [];
  let workspaceAttempts = 0;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    const headers = new Headers(init?.headers);
    calls.push({ url, authorization: headers.get('authorization'), body: typeof init?.body === 'string' ? init.body : undefined, requestId: headers.get('x-request-id'), correlationId: headers.get('x-correlation-id') });
    if (url.endsWith('/auth/refresh')) {
      return Response.json({
        accessToken: 'b'.repeat(64),
        refreshToken: 'c'.repeat(64),
        tokenType: 'Bearer',
        expiresAt: '2026-10-29T12:15:00.000Z',
        refreshExpiresAt: '2026-11-28T12:00:00.000Z',
      });
    }
    workspaceAttempts += 1;
    if (workspaceAttempts === 1) return Response.json({ status: 401, code: 'SESSION_INVALID' }, { status: 401 });
    return Response.json([{ id: 'workspace-1' }]);
  };

  try {
    const result = await fetchWithSessionRefresh(new Request('http://localhost:3001/api/backend/workspaces'), '/workspaces', {
      accessToken: 'a'.repeat(64),
      refreshToken: 'r'.repeat(64),
    });
    assert.deepEqual(await result.response.json(), [{ id: 'workspace-1' }]);
    assert.deepEqual(result.rotatedTokens, {
      accessToken: 'b'.repeat(64),
      refreshToken: 'c'.repeat(64),
      tokenType: 'Bearer',
      expiresAt: '2026-10-29T12:15:00.000Z',
      refreshExpiresAt: '2026-11-28T12:00:00.000Z',
    });
    assert.equal(result.clearSession, false);
    assert.equal(calls.length, 3);
    assert.equal(calls[0]?.authorization, `Bearer ${'a'.repeat(64)}`);
    assert.equal(calls[1]?.url, 'https://api.example.test/v1/auth/refresh');
    assert.match(calls[1]?.body ?? '', /"refreshToken":"r{64}"/);
    assert.equal(calls[2]?.authorization, `Bearer ${'b'.repeat(64)}`);
    assert.equal(calls[0]?.requestId, calls[1]?.requestId);
    assert.equal(calls[1]?.requestId, calls[2]?.requestId);
    assert.equal(calls[0]?.correlationId, calls[1]?.correlationId);
    assert.equal(calls[1]?.correlationId, calls[2]?.correlationId);
  } finally {
    globalThis.fetch = previousFetch;
    if (previousBase === undefined) delete process.env.API_INTERNAL_BASE_URL;
    else process.env.API_INTERNAL_BASE_URL = previousBase;
  }
});

test('replayed or expired refresh token clears the session and is not retried repeatedly', async () => {
  const previousFetch = globalThis.fetch;
  const calls: string[] = [];
  globalThis.fetch = async (input) => {
    const url = String(input);
    calls.push(url);
    return Response.json({ status: 401, code: url.endsWith('/auth/refresh') ? 'REFRESH_TOKEN_REUSED' : 'SESSION_INVALID' }, { status: 401 });
  };

  try {
    const result = await fetchWithSessionRefresh(new Request('http://localhost:3001/api/backend/workspaces'), '/workspaces', {
      accessToken: 'a'.repeat(64),
      refreshToken: 'r'.repeat(64),
    });
    assert.equal(result.response.status, 401);
    assert.equal(result.clearSession, true);
    assert.equal(result.rotatedTokens, undefined);
    assert.deepEqual(calls, ['http://127.0.0.1:3000/v1/workspaces', 'http://127.0.0.1:3000/v1/auth/refresh']);
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test('multipart upload body and boundary survive access-token refresh retry unchanged', async () => {
  const previousBase = process.env.API_INTERNAL_BASE_URL;
  const previousFetch = globalThis.fetch;
  process.env.API_INTERNAL_BASE_URL = 'https://api.example.test/v1';
  const calls: Array<{ url: string; contentType: string | null; body: Uint8Array | undefined }> = [];
  let attempts = 0;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    const headers = new Headers(init?.headers);
    const bytes = init?.body instanceof ArrayBuffer
      ? new Uint8Array(init.body)
      : init?.body instanceof Uint8Array
        ? init.body
        : undefined;
    calls.push({ url, contentType: headers.get('content-type'), body: bytes });
    if (url.endsWith('/auth/refresh')) return Response.json({
      accessToken: 'b'.repeat(64), refreshToken: 'c'.repeat(64), tokenType: 'Bearer',
      expiresAt: '2026-10-29T12:15:00.000Z', refreshExpiresAt: '2026-11-28T12:00:00.000Z',
    });
    attempts += 1;
    return attempts === 1
      ? Response.json({ status: 401, code: 'SESSION_INVALID' }, { status: 401 })
      : Response.json({ rows: [] });
  };

  try {
    const form = new FormData();
    form.set('mapping', JSON.stringify({ fullName: 0, profession: 1 }));
    form.set('file', new File(['Ad Soyad,Meslek\nAda Test,NURSE\n'], 'staff.csv', { type: 'text/csv' }));
    const request = new Request('http://localhost:3001/api/backend/workspaces/9f3ea773-ade3-492a-9b1f-930c74683840/employees/imports/preview', {
      method: 'POST', body: form,
    });
    const expected = new Uint8Array(await request.clone().arrayBuffer());
    const expectedType = request.headers.get('content-type');
    const result = await fetchWithSessionRefresh(request, '/workspaces/9f3ea773-ade3-492a-9b1f-930c74683840/employees/imports/preview', {
      accessToken: 'a'.repeat(64), refreshToken: 'r'.repeat(64),
    });
    assert.equal(result.response.status, 200);
    assert.equal(calls.length, 3);
    assert.equal(calls[0]?.contentType, expectedType);
    assert.equal(calls[2]?.contentType, expectedType);
    assert.deepEqual(calls[0]?.body, expected);
    assert.deepEqual(calls[2]?.body, expected);
  } finally {
    globalThis.fetch = previousFetch;
    if (previousBase === undefined) delete process.env.API_INTERNAL_BASE_URL;
    else process.env.API_INTERNAL_BASE_URL = previousBase;
  }
});

test('multipart requests above the API upload cap are rejected before upstream or refresh fetches', async () => {
  const previousFetch = globalThis.fetch;
  const calls: string[] = [];
  globalThis.fetch = async (input) => {
    calls.push(String(input));
    return Response.json({ status: 401, code: 'SESSION_INVALID' }, { status: 401 });
  };
  try {
    const request = new Request('http://localhost:3001/api/backend/workspaces/9f3ea773-ade3-492a-9b1f-930c74683840/employees/imports/preview', {
      method: 'POST',
      headers: { 'content-type': 'multipart/form-data; boundary=small', 'content-length': String(5 * 1024 * 1024 + 16 * 1024 + 1) },
      body: 'oversized',
    });
    const result = await fetchWithSessionRefresh(request, '/workspaces/9f3ea773-ade3-492a-9b1f-930c74683840/employees/imports/preview', {
      accessToken: 'a'.repeat(64), refreshToken: 'r'.repeat(64),
    });
    assert.equal(result.response.status, 413);
    assert.deepEqual(calls, []);

    const chunks = [new Uint8Array(5 * 1024 * 1024), new Uint8Array(16 * 1024 + 1)];
    const streamRequest = new Request('http://localhost:3001/api/backend/workspaces/9f3ea773-ade3-492a-9b1f-930c74683840/employees/imports/preview', {
      method: 'POST',
      headers: { 'content-type': 'multipart/form-data; boundary=streamed' },
      body: new ReadableStream<Uint8Array>({
        start(controller) { for (const chunk of chunks) controller.enqueue(chunk); controller.close(); },
      }),
      duplex: 'half',
    } as RequestInit);
    assert.equal(streamRequest.headers.get('content-length'), null);
    const streamed = await fetchWithSessionRefresh(streamRequest, '/workspaces/9f3ea773-ade3-492a-9b1f-930c74683840/employees/imports/preview', {
      accessToken: 'a'.repeat(64), refreshToken: 'r'.repeat(64),
    });
    assert.equal(streamed.response.status, 413);
    assert.deepEqual(calls, []);
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test('session proxy carries browser correlation IDs through refresh and retry', async () => {
  const previousBase = process.env.API_INTERNAL_BASE_URL;
  const previousFetch = globalThis.fetch;
  process.env.API_INTERNAL_BASE_URL = 'https://api.example.test/v1';
  const observed: Array<[string | null, string | null]> = [];
  let protectedCalls = 0;
  globalThis.fetch = async (input, init) => {
    const headers = new Headers(init?.headers);
    observed.push([headers.get('x-request-id'), headers.get('x-correlation-id')]);
    if (String(input).endsWith('/auth/refresh')) return Response.json({ accessToken: 'b'.repeat(64), refreshToken: 'c'.repeat(64),
      tokenType: 'Bearer', expiresAt: '2026-10-30T12:00:00.000Z', refreshExpiresAt: '2026-11-30T12:00:00.000Z' });
    protectedCalls += 1;
    return protectedCalls === 1 ? Response.json({ code: 'SESSION_INVALID' }, { status: 401 }) : Response.json({ ok: true });
  };
  try {
    await fetchWithSessionRefresh(new Request('http://localhost:3001/api/backend/workspaces', { headers: {
      'x-request-id': 'request-12345678', 'x-correlation-id': 'correlation-12345678',
    } }), '/workspaces', { accessToken: 'a'.repeat(64), refreshToken: 'r'.repeat(64) });
    assert.deepEqual(observed, Array(3).fill(['request-12345678', 'correlation-12345678']));
  } finally {
    globalThis.fetch = previousFetch;
    if (previousBase === undefined) delete process.env.API_INTERNAL_BASE_URL;
    else process.env.API_INTERNAL_BASE_URL = previousBase;
  }
});
