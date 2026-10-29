const { test } = require('node:test');
const assert = require('node:assert/strict');
const { forkPublishedRevision, assertDraftRevisionForUpdate, transitionRevision } = require('../dist/modules/scheduling/domain/schedule-aggregate');

const published = {
  id: 'revision-published', scheduleId: 'schedule-a', organizationId: 'workspace-a', revisionNumber: 3,
  status: 'PUBLISHED', version: 4, startDate: '2026-11-01', endDate: '2026-11-30',
};

test('editing a published schedule forks an immutable source into the next draft revision', () => {
  const draft = forkPublishedRevision(published, 4, 'revision-draft', 4);
  assert.deepEqual(draft, {
    ...published, id: 'revision-draft', revisionNumber: 4, status: 'DRAFT', version: 1,
  });
  assert.equal(published.status, 'PUBLISHED');
  assert.equal(published.revisionNumber, 3);
  assert.throws(() => assertDraftRevisionForUpdate(published, 4), /SCHEDULE_REVISION_IMMUTABLE/);
});

test('expectedVersion rejects stale revision mutations with a conflict code', () => {
  assert.throws(() => assertDraftRevisionForUpdate({ ...published, status: 'DRAFT', version: 5 }, 4), /SCHEDULE_REVISION_VERSION_CONFLICT/);
});

test('revision status transitions increment version and published revisions stay immutable', () => {
  const draft = { ...published, status: 'DRAFT', version: 1 };
  const ready = transitionRevision(draft, 1, 'READY');
  assert.equal(ready.status, 'READY');
  assert.equal(ready.version, 2);
  const next = transitionRevision(ready, 2, 'PUBLISHED');
  assert.equal(next.status, 'PUBLISHED');
  assert.equal(next.version, 3);
  assert.throws(() => transitionRevision(next, 3, 'DRAFT'), /INVALID_REVISION_TRANSITION/);
});
