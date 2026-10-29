const { test }=require('node:test');
const assert=require('node:assert/strict');
const { createHash }=require('node:crypto');
const { requireCurrentPublishedExport, exportDigest }=require('../dist/modules/scheduling/application/published-export-policy');

const snapshot=(status='PUBLISHED',publishedAt='2026-10-29T12:00:00.000Z')=>({
  revisionId:'revision-1',revision:{status,publishedAt}
});

test('only the current published revision may be shared',()=>{
  assert.doesNotThrow(()=>requireCurrentPublishedExport(snapshot(),'revision-1'));
  assert.throws(()=>requireCurrentPublishedExport(snapshot(),'revision-2'),/PUBLISHED_SCHEDULE_NOT_FOUND/);
  assert.throws(()=>requireCurrentPublishedExport(snapshot('DRAFT'),'revision-1'),/PUBLISHED_SCHEDULE_NOT_FOUND/);
  assert.throws(()=>requireCurrentPublishedExport(snapshot('PUBLISHED',null),'revision-1'),/PUBLISHED_SCHEDULE_NOT_FOUND/);
  assert.throws(()=>requireCurrentPublishedExport(snapshot(),null),/PUBLISHED_SCHEDULE_NOT_FOUND/);
});
test('export audit uses digest and size, never raw personal data',()=>{
  const content=Buffer.from('synthetic private roster test');
  const digest=exportDigest(content);
  assert.equal(digest.bytes,content.byteLength);
  assert.equal(digest.sha256,createHash('sha256').update(content).digest('hex'));
  assert.equal(JSON.stringify(digest).includes('synthetic'),false);
});
