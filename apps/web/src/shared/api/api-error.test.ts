import assert from 'node:assert/strict';
import test from 'node:test';
import { ApiProblemError, parseApiResponse } from './api-error';

test('parseApiResponse returns JSON for a successful response', async () => {
  const response = new Response(JSON.stringify({ id: 'workspace-1' }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });

  assert.deepEqual(await parseApiResponse<{ id: string }>(response), { id: 'workspace-1' });
});

test('parseApiResponse preserves safe API problem details', async () => {
  const response = new Response(JSON.stringify({
    type: 'about:blank',
    title: 'Unauthorized',
    status: 401,
    code: 'SESSION_INVALID',
    requestId: 'request-1',
    correlationId: 'correlation-1',
  }), {
    status: 401,
    headers: { 'content-type': 'application/problem+json' },
  });

  await assert.rejects(parseApiResponse(response), (error: unknown) => {
    assert.ok(error instanceof ApiProblemError);
    assert.equal(error.status, 401);
    assert.equal(error.code, 'SESSION_INVALID');
    assert.equal(error.correlationId, 'correlation-1');
    return true;
  });
});

test('parseApiResponse rejects malformed success payloads with a stable safe code', async () => {
  const response = new Response('<html>upstream failure</html>', {
    status: 200,
    headers: { 'content-type': 'text/html' },
  });

  await assert.rejects(parseApiResponse(response), (error: unknown) => {
    assert.ok(error instanceof ApiProblemError);
    assert.equal(error.status, 502);
    assert.equal(error.code, 'INVALID_API_RESPONSE');
    assert.equal(error.correlationId, undefined);
    return true;
  });
});
