import assert from 'node:assert/strict';
import test from 'node:test';
import { apiRequest } from './api-client';

test('apiRequest targets only the configured API origin and supplies the server token', async () => {
  const previousBase = process.env.API_INTERNAL_BASE_URL;
  const previousFetch = globalThis.fetch;
  process.env.API_INTERNAL_BASE_URL = 'https://api.example.test/v1';
  let receivedUrl = '';
  let receivedAuthorization: string | null = null;
  globalThis.fetch = async (input, init) => {
    receivedUrl = String(input);
    receivedAuthorization = new Headers(init?.headers).get('authorization');
    return Response.json({ id: 'workspace-1' });
  };

  try {
    const body = await apiRequest<{ id: string }>('/workspaces', { method: 'GET' }, 'a'.repeat(64));
    assert.deepEqual(body, { id: 'workspace-1' });
    assert.equal(receivedUrl, 'https://api.example.test/v1/workspaces');
    assert.equal(receivedAuthorization, `Bearer ${'a'.repeat(64)}`);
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
