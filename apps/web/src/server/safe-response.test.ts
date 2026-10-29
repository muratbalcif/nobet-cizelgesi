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

test('safe upstream response preserves XLSX bytes and validates the workbook attachment filename', async () => {
  const bytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x00]);
  const upstream = new Response(bytes, { headers: {
    'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'content-disposition': 'attachment; filename="nobet-cizelgesi-r2.xlsx"',
  } });
  const response = await safeUpstreamResponse(upstream);
  assert.equal(response.headers.get('content-type'), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  assert.equal(response.headers.get('content-disposition'), 'attachment; filename="nobet-cizelgesi-r2.xlsx"');
  assert.deepEqual(new Uint8Array(await response.arrayBuffer()), bytes);
});
