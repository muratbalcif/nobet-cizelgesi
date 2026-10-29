const { test } = require('node:test');
const assert = require('node:assert/strict');
const { compareScheduleRevisions } = require('../dist/modules/scheduling/domain/schedule-revision-diff');

function revision(shifts) { return { id: 'revision', revisionNumber: 1, shifts }; }
function shift(id, overrides = {}) {
  return {
    id, shiftTypeId: 'day', startsAt: '2026-11-01T08:00:00.000Z', endsAt: '2026-11-01T16:00:00.000Z',
    requiredCount: 2, requiredSkillCode: null, assignments: [], ...overrides,
  };
}

test('revision comparison reports added, removed, and changed shifts and assignments deterministically', () => {
  const base = revision([
    shift('changed', { assignments: [{ employeeId: 'employee-b', source: 'MANUAL' }] }),
    shift('removed', { assignments: [{ employeeId: 'employee-a', source: 'GENERATED' }] }),
  ]);
  const target = revision([
    shift('changed', { startsAt: '2026-11-01T09:00:00.000Z', requiredCount: 3, assignments: [{ employeeId: 'employee-c', source: 'MANUAL' }] }),
    shift('added', { assignments: [{ employeeId: 'employee-d', source: 'MANUAL' }] }),
  ]);

  const result = compareScheduleRevisions(base, target);

  assert.deepEqual(result.shifts.added.map(({ shiftId }) => shiftId), ['added']);
  assert.deepEqual(result.shifts.removed.map(({ shiftId }) => shiftId), ['removed']);
  assert.deepEqual(result.shifts.changed, [{ shiftId: 'changed', fields: ['startsAt', 'requiredCount'] }]);
  assert.deepEqual(result.assignments.added, [
    { shiftId: 'added', employeeId: 'employee-d', source: 'MANUAL' },
    { shiftId: 'changed', employeeId: 'employee-c', source: 'MANUAL' },
  ]);
  assert.deepEqual(result.assignments.removed, [
    { shiftId: 'changed', employeeId: 'employee-b', source: 'MANUAL' },
    { shiftId: 'removed', employeeId: 'employee-a', source: 'GENERATED' },
  ]);
  assert.deepEqual(result.assignments.changed, []);
  assert.deepEqual(result.summary, {
    addedShifts: 1, removedShifts: 1, changedShifts: 1,
    addedAssignments: 2, removedAssignments: 2, changedAssignments: 0, totalChanges: 7,
  });
  assert.deepEqual(compareScheduleRevisions(base, target), result);
});

test('revision comparison returns a zero summary for identical revision snapshots', () => {
  const snapshot = revision([shift('same', { assignments: [{ employeeId: 'employee-a', source: 'MANUAL' }] })]);
  const result = compareScheduleRevisions(snapshot, structuredClone(snapshot));

  assert.deepEqual(result.shifts, { added: [], removed: [], changed: [] });
  assert.deepEqual(result.assignments, { added: [], removed: [], changed: [] });
  assert.deepEqual(result.summary, {
    addedShifts: 0, removedShifts: 0, changedShifts: 0,
    addedAssignments: 0, removedAssignments: 0, changedAssignments: 0, totalChanges: 0,
  });
});

test('a copied shift with a new database id remains the same logical shift', () => {
  const base = revision([shift('old-database-id', { logicalShiftId: 'logical-1', assignments: [{ employeeId: 'employee-a', source: 'GENERATED' }] })]);
  const target = revision([shift('new-database-id', { logicalShiftId: 'logical-1', assignments: [{ employeeId: 'employee-a', source: 'GENERATED' }] })]);

  const result = compareScheduleRevisions(base, target);

  assert.deepEqual(result.shifts, { added: [], removed: [], changed: [] });
  assert.deepEqual(result.assignments, { added: [], removed: [], changed: [] });
  assert.equal(result.summary.totalChanges, 0);
});
