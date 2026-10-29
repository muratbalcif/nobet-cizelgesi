import assert from 'node:assert/strict';
import test from 'node:test';
import { assignmentCommandForDrop, assignmentPreviewLabel } from './schedule-assignment-interaction';
import { ScheduleCalendarItem } from './schedule-calendar-types';

const target: ScheduleCalendarItem = {
  localDate: '2026-11-02', shiftId: 'target-shift', scheduleId: 'schedule', scheduleName: 'Kasım', departmentId: 'unit', departmentName: 'Acil',
  revisionId: 'revision', revisionNumber: 1, revisionStatus: 'DRAFT', revisionVersion: 4, startsAt: '2026-11-02T08:00:00.000Z', endsAt: '2026-11-02T16:00:00.000Z',
  shiftTypeId: 'day', shiftTypeName: 'Gündüz', shiftPeriod: 'DAY', requiredCount: 1, assignments: [], assignedCount: 0, openCount: 1, warningCodes: [],
};

test('drop on an open slot proposes ASSIGN without mutating calendar data', () => {
  const command = assignmentCommandForDrop(target, 'employee-a', null);
  assert.deepEqual(command, { operation: 'ASSIGN', shiftId: 'target-shift', employeeId: 'employee-a' });
  assert.deepEqual(target.assignments, []);
  assert.equal(assignmentPreviewLabel('Ayşe', target, command), 'Ayşe → Gündüz · atama önizlemesi');
});

test('drop one assignment on another occupied slot proposes atomic SWAP', () => {
  const occupied = { ...target, assignments: [{ employeeId: 'employee-b', fullName: 'Bora', profession: 'NURSE', source: 'MANUAL' as const, departmentName: null, skills: [], verificationStatus: 'VERIFIED' as const }], assignedCount: 1, openCount: 0 };
  const command = assignmentCommandForDrop(occupied, 'employee-a', 'source-shift');
  assert.deepEqual(command, { operation: 'SWAP', shiftId: 'target-shift', employeeId: 'employee-b', replacementEmployeeId: 'employee-a', sourceAssignmentShiftId: 'source-shift' });
  assert.equal(occupied.assignments[0].employeeId, 'employee-b');
  assert.equal(assignmentPreviewLabel('Ayşe', occupied, command), 'Ayşe ↔ Bora · değişim önizlemesi');
});

test('drop one assignment on an open slot proposes a MOVE that names the source shift', () => {
  const open = { ...target, assignments: [] };
  const command = assignmentCommandForDrop(open, 'employee-a', 'source-shift');
  assert.deepEqual(command, { operation: 'MOVE', shiftId: 'target-shift', employeeId: 'employee-a', sourceAssignmentShiftId: 'source-shift' });
});
