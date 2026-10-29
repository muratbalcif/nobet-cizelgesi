import { test } from 'node:test';
import assert from 'node:assert/strict';
import { safeUpstreamResponse } from './safe-response';
import { workspaceApiPath } from './request-security';

const w='2290346f-c6f2-480b-8567-07c5e927fa62';
const s='11111111-1111-4111-8111-111111111111';
const r='22222222-2222-4222-8222-222222222222';

test('web proxy allows only precise published read and download routes',()=>{
  const segments=['workspaces',w,'schedules',s,'revisions',r,'published'];
  assert.equal(workspaceApiPath(segments,'GET'),`/workspaces/${w}/schedules/${s}/revisions/${r}/published`);
  assert.equal(workspaceApiPath([...segments,'pdf'],'GET'),`/workspaces/${w}/schedules/${s}/revisions/${r}/published/pdf`);
  assert.equal(workspaceApiPath([...segments,'xlsx'],'GET'),`/workspaces/${w}/schedules/${s}/revisions/${r}/published/xlsx`);
  assert.equal(workspaceApiPath([...segments,'pdf'],'POST'),null);
  assert.equal(workspaceApiPath([...segments,'../pdf'],'GET'),null);
});
test('sensitive exported response cannot be cached or sniffed',async()=>{
  const upstream=new Response(new Uint8Array([37,80,68,70]),{headers:{
    'content-type':'application/pdf',
    'content-disposition':'attachment; filename="nobet-cizelgesi-r1-a4-detail.pdf"',
    'cache-control':'public, max-age=86400',
  }});
  const response=await safeUpstreamResponse(upstream);
  assert.match(response.headers.get('cache-control')??'',/no-store/);
  assert.equal(response.headers.get('x-content-type-options'),'nosniff');
  assert.equal(response.headers.get('cross-origin-resource-policy'),'same-origin');
  assert.equal(response.headers.get('content-disposition'),'attachment; filename="nobet-cizelgesi-r1-a4-detail.pdf"');
});
test('untrusted file names are not forwarded',async()=>{
  const response=await safeUpstreamResponse(new Response('x',{headers:{
    'content-disposition':'attachment; filename="../personnel.csv"',
  }}));
  assert.equal(response.headers.get('content-disposition'),null);
});
