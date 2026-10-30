import assert from 'node:assert/strict';
import test from 'node:test';
import { apiRequest } from './api-client';

test('apiRequest targets only the configured API origin and supplies the server token', async () => {
  const previousBase = process.env.API_INTERNAL_BASE_URL;
  const previousFetch = globalThis.fetch;
  process.env.API_INTERNAL_BASE_URL = 'https://api.example.test/v1';
  let receivedUrl = '';
  let receivedAuthorization: string | null = null;
  let receivedCorrelationId: string | null = null;
  let receivedRequestId: string | null = null;
  globalThis.fetch = async (input, init) => {
    receivedUrl = String(input);
    receivedAuthorization = new Headers(init?.headers).get('authorization');
    receivedCorrelationId = new Headers(init?.headers).get('x-correlation-id');
    receivedRequestId = new Headers(init?.headers).get('x-request-id');
    return Response.json({ id: 'workspace-1' });
  };

  try {
    const body = await apiRequest<{ id: string }>('/workspaces', { method: 'GET' }, 'a'.repeat(64));
    assert.deepEqual(body, { id: 'workspace-1' });
    assert.equal(receivedUrl, 'https://api.example.test/v1/workspaces');
    assert.equal(receivedAuthorization, `Bearer ${'a'.repeat(64)}`);
    assert.match(receivedCorrelationId ?? '', /^[A-Za-z0-9-]{8,64}$/u);
    assert.equal(receivedRequestId, receivedCorrelationId);
  } finally {
    globalThis.fetch = previousFetch;
    if (previousBase === undefined) delete process.env.API_INTERNAL_BASE_URL;
    else process.env.API_INTERNAL_BASE_URL = previousBase;
  }
});

test('apiRequest rejects path traversal before making an upstream request', async () => {
  const previousFetch = globalThis.fetch;
  let requested = false;
  globalThis.fetch = async () => {
    requested = true;
    return Response.json({});
  };

  try {
    await assert.rejects(apiRequest('/../auth/login'), { code: 'INVALID_API_PATH' });
    assert.equal(requested, false);
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test('production allows explicit private-network HTTP for the same-origin proxy upstream', async () => {
  const previousBase = process.env.API_INTERNAL_BASE_URL;
  const previousAllow = process.env.API_INTERNAL_ALLOW_HTTP;
  const previousNodeEnv = process.env.NODE_ENV;
  const previousFetch = globalThis.fetch;
  process.env.API_INTERNAL_BASE_URL = 'http://api:3000/v1';
  process.env.API_INTERNAL_ALLOW_HTTP = 'true';
  Reflect.set(process.env, 'NODE_ENV', 'production');
  let receivedUrl = '';
  globalThis.fetch = async (input) => {
    receivedUrl = String(input);
    return Response.json({ ok: true });
  };

  try {
    assert.deepEqual(await apiRequest('/health'), { ok: true });
    assert.equal(receivedUrl, 'http://api:3000/v1/health');
  } finally {
    globalThis.fetch = previousFetch;
    if (previousBase === undefined) delete process.env.API_INTERNAL_BASE_URL;
    else process.env.API_INTERNAL_BASE_URL = previousBase;
    if (previousAllow === undefined) delete process.env.API_INTERNAL_ALLOW_HTTP;
    else process.env.API_INTERNAL_ALLOW_HTTP = previousAllow;
    if (previousNodeEnv === undefined) Reflect.deleteProperty(process.env, 'NODE_ENV');
    else Reflect.set(process.env, 'NODE_ENV', previousNodeEnv);
  }
});

test('production still rejects HTTP upstream unless the private-network exception is explicit', async () => {
  const previousBase = process.env.API_INTERNAL_BASE_URL;
  const previousAllow = process.env.API_INTERNAL_ALLOW_HTTP;
  const previousNodeEnv = process.env.NODE_ENV;
  const previousFetch = globalThis.fetch;
  process.env.API_INTERNAL_BASE_URL = 'http://api:3000/v1';
  delete process.env.API_INTERNAL_ALLOW_HTTP;
  Reflect.set(process.env, 'NODE_ENV', 'production');
  let requested = false;
  globalThis.fetch = async () => {
    requested = true;
    return Response.json({});
  };

  try {
    await assert.rejects(apiRequest('/health'), { code: 'API_CONFIGURATION_INVALID' });
    assert.equal(requested, false);
  } finally {
    globalThis.fetch = previousFetch;
    if (previousBase === undefined) delete process.env.API_INTERNAL_BASE_URL;
    else process.env.API_INTERNAL_BASE_URL = previousBase;
    if (previousAllow === undefined) delete process.env.API_INTERNAL_ALLOW_HTTP;
    else process.env.API_INTERNAL_ALLOW_HTTP = previousAllow;
    if (previousNodeEnv === undefined) Reflect.deleteProperty(process.env, 'NODE_ENV');
    else Reflect.set(process.env, 'NODE_ENV', previousNodeEnv);
  }
});

test('apiRequest preserves validated request and correlation IDs for tracing', async () => {
  const previousBase = process.env.API_INTERNAL_BASE_URL;
  const previousFetch = globalThis.fetch;
  process.env.API_INTERNAL_BASE_URL = 'https://api.example.test/v1';
  let forwarded: Headers | undefined;
  globalThis.fetch = async (_input, init) => {
    forwarded = new Headers(init?.headers);
    return Response.json({ ok: true });
  };
  try {
    await apiRequest('/health', { headers: { 'x-request-id': 'request-12345678', 'x-correlation-id': 'correlation-12345678' } });
    assert.equal(forwarded?.get('x-request-id'), 'request-12345678');
    assert.equal(forwarded?.get('x-correlation-id'), 'correlation-12345678');
  } finally {
    globalThis.fetch = previousFetch;
    if (previousBase === undefined) delete process.env.API_INTERNAL_BASE_URL;
    else process.env.API_INTERNAL_BASE_URL = previousBase;
  }
});
