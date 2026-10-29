const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  localCalendarDate,
  monthSearchWindow,
  solverProjectionVersionMatches,
  verifiedSolverAssignments,
} = require('../dist/modules/scheduling/domain/schedule-calendar');

test('calendar date uses workspace timezone when an overnight shift crosses local midnight', () => {
  assert.equal(localCalendarDate('2026-11-01T01:30:00.000Z', 'America/Los_Angeles'), '2026-10-31');
});

test('month query window includes the full IANA timezone offset at both month edges', () => {
  const range = monthSearchWindow(2026, 11);
  assert.equal(range.from.toISOString(), '2026-10-30T12:00:00.000Z');
  assert.equal(range.until.toISOString(), '2026-12-02T12:00:00.000Z');
});

test('calendar local date follows the DST offset active at the shift instant', () => {
  assert.equal(localCalendarDate('2026-03-08T07:30:00.000Z', 'America/Los_Angeles'), '2026-03-07');
  assert.equal(localCalendarDate('2026-03-08T08:30:00.000Z', 'America/Los_Angeles'), '2026-03-08');
});

test('generated assignments remain visible after READY validation and publication version increments', () => {
  assert.equal(solverProjectionVersionMatches(2, 3, 'GENERATING'), true);
  assert.equal(solverProjectionVersionMatches(2, 4, 'READY'), true);
  assert.equal(solverProjectionVersionMatches(2, 5, 'PUBLISHED'), true);
  assert.equal(solverProjectionVersionMatches(2, 2, 'READY'), false);
  assert.equal(solverProjectionVersionMatches(2, 4, 'DRAFT'), false);
  assert.equal(solverProjectionVersionMatches(2, 99, 'ARCHIVED'), false);
});

test('verified solver assignments require matching identity, rule version and independent attestation', () => {
  const identity = {
    jobId: 'job-1', tenantId: 'tenant-1', scheduleId: 'schedule-1', revisionId: 'revision-1',
    snapshotHash: `sha256:${'a'.repeat(64)}`, rulesetVersionId: 'rules-1',
  };
  const result = {
    ...identity, schemaVersion: '1.0', status: 'FEASIBLE', assignments: [{ employeeId: 'employee-1', shiftId: 'shift-1' }],
    independentValidation: { valid: true, validatorVersion: '1', crossUnitTemporaryStaffing: 'UNVERIFIED', violations: [], warnings: ['CROSS_UNIT_TEMPORARY_STAFFING_UNVERIFIED'] },
  };

  assert.deepEqual(verifiedSolverAssignments(result, identity), {
    assignments: [{ employeeId: 'employee-1', shiftId: 'shift-1' }],
    warningCodes: ['CROSS_UNIT_TEMPORARY_STAFFING_UNVERIFIED'],
  });
});

test('malformed, stale, cross-tenant, hash-mismatched or unvalidated solver results are not assignments', () => {
  const identity = {
    jobId: 'job-1', tenantId: 'tenant-1', scheduleId: 'schedule-1', revisionId: 'revision-1',
    snapshotHash: `sha256:${'a'.repeat(64)}`, rulesetVersionId: 'rules-1',
  };
  const result = {
    ...identity, schemaVersion: '1.0', status: 'OPTIMAL', assignments: [{ employeeId: 'employee-1', shiftId: 'shift-1' }],
    independentValidation: { valid: true, validatorVersion: '1', crossUnitTemporaryStaffing: 'NOT_PRESENT', violations: [], warnings: [] },
  };

  assert.equal(verifiedSolverAssignments(null, identity), undefined);
  assert.deepEqual(verifiedSolverAssignments({ ...result, schemaVersion: '2.0' }, identity), {
    assignments: [{ employeeId: 'employee-1', shiftId: 'shift-1' }], warningCodes: [],
  });
  assert.equal(verifiedSolverAssignments({ ...result, tenantId: 'tenant-2' }, identity), undefined);
  assert.equal(verifiedSolverAssignments({ ...result, revisionId: 'revision-old' }, identity), undefined);
  assert.equal(verifiedSolverAssignments({ ...result, snapshotHash: `sha256:${'b'.repeat(64)}` }, identity), undefined);
  assert.equal(verifiedSolverAssignments({ ...result, rulesetVersionId: 'rules-old' }, identity), undefined);
  assert.equal(verifiedSolverAssignments({ ...result, independentValidation: null }, identity), undefined);
  assert.equal(verifiedSolverAssignments({ ...result, assignments: [{ employeeId: 7, shiftId: 'shift-1' }] }, identity), undefined);
});
