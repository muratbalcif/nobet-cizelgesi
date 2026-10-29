import { test } from 'node:test';
import assert from 'node:assert/strict';
import { safeUpstreamResponse } from './safe-response';

test('safe upstream response preserves PDF bytes and a validated attachment filename', async () => {
  const bytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31]);
  const upstream = new Response(bytes, { headers: {
    'content-type': 'application/pdf',
    'content-disposition': 'attachment; filename="nobet-cizelgesi-r2-a4-detail.pdf"',
  } });
  const response = await safeUpstreamResponse(upstream);
  assert.equal(response.headers.get('content-type'), 'application/pdf');
  assert.equal(response.headers.get('content-disposition'), 'attachment; filename="nobet-cizelgesi-r2-a4-detail.pdf"');
  assert.deepEqual(new Uint8Array(await response.arrayBuffer()), bytes);
});
