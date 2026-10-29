import assert from 'node:assert/strict';
import { test } from 'node:test';
import { revisionChangeSummary } from './revision-history-presenters';

test('revision summary presents each shift and assignment change in Turkish', () => {
  assert.equal(revisionChangeSummary({
    addedShifts: 1, removedShifts: 2, changedShifts: 3,
    addedAssignments: 4, removedAssignments: 5, changedAssignments: 6, totalChanges: 21,
  }), '1 vardiya eklendi · 2 vardiya kaldırıldı · 3 vardiya bilgisi değişti · 4 atama eklendi · 5 atama kaldırıldı · 6 atama yöntemi değişti');
});

test('revision summary has a clear empty-diff label', () => {
  assert.equal(revisionChangeSummary({
    addedShifts: 0, removedShifts: 0, changedShifts: 0,
    addedAssignments: 0, removedAssignments: 0, changedAssignments: 0, totalChanges: 0,
  }), 'Değişiklik yok');
});
