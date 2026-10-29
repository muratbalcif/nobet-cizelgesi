import assert from 'node:assert/strict';
import test from 'node:test';
import { canPreviewImport } from './employee-import-mapping';

test('import mapping requires distinct name and profession columns', () => {
  assert.equal(canPreviewImport({ fullName: 0 }), false);
  assert.equal(canPreviewImport({ fullName: 0, profession: 0 }), false);
  assert.equal(canPreviewImport({ fullName: 0, profession: 1, fte: 1 }), false);
  assert.equal(canPreviewImport({ fullName: 0, profession: 1, fte: 2 }), true);
});
