const { test } = require('node:test');
const assert = require('node:assert/strict');
const { validateIndependentSolverResult } = require('../dist/modules/optimization/domain/independent-solver-result-validator');

const input = {
  schemaVersion: '2.0', jobId: 'job-1', tenantId: 'tenant-1', scheduleId: 'schedule-1', revisionId: 'revision-1',
  snapshotHash: 'sha256:' + 'a'.repeat(64), rulesetVersionId: 'rules-1', minimumRestMinutes: 660,
  maximumWorkMinutesPerRolling7Days: 2880, maximumConsecutiveShiftDays: 6,
  fairnessWeights: { night: 10, weekend: 10, holiday: 0, preference: 0 },
  employees: [{ id: 'employee-1', profession: 'NURSE', skillCodes: ['ICU'], fte: 1, eligible: true }],
  shifts: [{ id: 'shift-1', startsAt: '2026-11-02T08:00:00.000Z', endsAt: '2026-11-02T16:00:00.000Z', localDate: '2026-11-02', dayType: 'WEEKDAY', period: 'DAY', requiredCount: 1, profession: 'NURSE', skillCode: 'ICU' }],
  approvedAbsences: [], unavailablePeriods: [], preferences: [], lockedAssignments: [], historicalWorkload: [],
};
const result = { schemaVersion: '2.0', jobId: 'job-1', tenantId: 'tenant-1', scheduleId: 'schedule-1', revisionId: 'revision-1',
  snapshotHash: input.snapshotHash, rulesetVersionId: 'rules-1', status: 'FEASIBLE', assignments: [{ employeeId: 'employee-1', shiftId: 'shift-1' }] };
const policy = { minimumRestMinutes: 660, maximumWorkMinutesPerRolling7Days: 2880, maximumConsecutiveShiftDays: 6,
  fairnessWeights: input.fairnessWeights, requiredQualifications: [] };
const identity = { jobId: 'job-1', tenantId: 'tenant-1', scheduleId: 'schedule-1', revisionId: 'revision-1', snapshotHash: input.snapshotHash, rulesetVersionId: 'rules-1' };

test('independent validator attests a valid solver output and flags unverified external staffing', () => {
  const attestation = validateIndependentSolverResult(result, input, policy, identity, { publishedDuties: [], hasUnverifiedTemporaryStaffing: true });
  assert.equal(attestation.valid, true);
  assert.equal(attestation.crossUnitTemporaryStaffing, 'UNVERIFIED');
  assert.equal(validateIndependentSolverResult(result, input, policy, identity).crossUnitTemporaryStaffing, 'NOT_PRESENT');
  assert.deepEqual(attestation.violations, []);
});

test('independent validator rejects identity and hash substitution', () => {
  assert.throws(() => validateIndependentSolverResult({ ...result, tenantId: 'other-tenant' }, input, policy, identity), /SOLVER_RESULT_TENANT_MISMATCH/);
  assert.throws(() => validateIndependentSolverResult({ ...result, snapshotHash: 'sha256:' + 'b'.repeat(64) }, input, policy, identity), /SOLVER_RESULT_SNAPSHOT_HASH_MISMATCH/);
});

test('independent validator rejects malicious assignments violating qualification, leave, or coverage', () => {
  assert.throws(() => validateIndependentSolverResult({ ...result, assignments: [{ employeeId: 'foreign-employee', shiftId: 'shift-1' }] }, input, policy, identity), /SOLVER_RESULT_ASSIGNMENT_INVALID/);
  assert.throws(() => validateIndependentSolverResult(result, { ...input, approvedAbsences: [{ employeeId: 'employee-1', startsAt: '2026-11-02T07:00:00Z', endsAt: '2026-11-02T09:00:00Z' }] }, policy, identity), /SOLVER_RESULT_HARD_RULE_VIOLATION/);
  assert.throws(() => validateIndependentSolverResult({ ...result, assignments: [] }, input, policy, identity), /SOLVER_RESULT_HARD_RULE_VIOLATION/);
});

test('independent validator checks published duties against rest and work limits', () => {
  const prior = [{ employeeId: 'employee-1', startsAt: '2026-11-01T20:00:00.000Z', endsAt: '2026-11-02T04:00:00.000Z', localDate: '2026-11-01' }];
  assert.throws(() => validateIndependentSolverResult(result, input, policy, identity, { publishedDuties: prior }), /SOLVER_RESULT_HARD_RULE_VIOLATION/);
});

test('independent validator rejects missing profession skill and overlapping solver shifts', () => {
  assert.throws(() => validateIndependentSolverResult(result, { ...input, employees: [{ ...input.employees[0], skillCodes: [] }] }, policy, identity), /SOLVER_RESULT_HARD_RULE_VIOLATION/);
  const secondShift = { ...input.shifts[0], id: 'shift-2' };
  assert.throws(() => validateIndependentSolverResult({ ...result, assignments: [...result.assignments, { employeeId: 'employee-1', shiftId: 'shift-2' }] },
    { ...input, shifts: [...input.shifts, secondShift] }, policy, identity), /SOLVER_RESULT_HARD_RULE_VIOLATION/);
});

test('independent validator rejects published workload above the rolling work limit', () => {
  const futureInput = { ...input, shifts: [{ ...input.shifts[0], startsAt: '2026-11-08T08:00:00.000Z', endsAt: '2026-11-08T16:00:00.000Z', localDate: '2026-11-08' }] };
  const futureResult = { ...result, assignments: [{ employeeId: 'employee-1', shiftId: 'shift-1' }] };
  const priorDuties = [
    { employeeId: 'employee-1', startsAt: '2026-11-02T00:00:00.000Z', endsAt: '2026-11-03T00:00:00.000Z', localDate: '2026-11-02' },
    { employeeId: 'employee-1', startsAt: '2026-11-04T00:00:00.000Z', endsAt: '2026-11-05T00:00:00.000Z', localDate: '2026-11-04' },
  ];
  assert.throws(() => validateIndependentSolverResult(futureResult, futureInput, policy, identity, { publishedDuties: priorDuties }), /SOLVER_RESULT_HARD_RULE_VIOLATION/);
});
