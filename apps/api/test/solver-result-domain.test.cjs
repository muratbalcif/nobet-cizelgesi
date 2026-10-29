const { test } = require('node:test');
const assert = require('node:assert/strict');
const { validateSolverResultV1, validateSolverResultAgainstRules } = require('../dist/modules/optimization/domain/validate-solver-result');
const expected={jobId:'j1',snapshotHash:'sha256:fixture',employeeIds:['e1'],shiftIds:['s1']};
const base=()=>({schemaVersion:'1.0',jobId:'j1',snapshotHash:'sha256:fixture',status:'FEASIBLE',assignments:[{employeeId:'e1',shiftId:'s1'}]});
test('valid solver assignment contract accepted but not published',()=>{assert.equal(validateSolverResultV1(base(),expected).status,'FEASIBLE')});
test('stale job hash is rejected',()=>assert.throws(()=>validateSolverResultV1({...base(),snapshotHash:'another'},expected),/STALE_SOLVER_OUTPUT/));
test('foreign employee is rejected',()=>assert.throws(()=>validateSolverResultV1({...base(),assignments:[{employeeId:'tenantB',shiftId:'s1'}]},expected),/FOREIGN_SOLVER_ASSIGNMENT/));
test('duplicate pair rejected',()=>assert.throws(()=>validateSolverResultV1({...base(),assignments:[...base().assignments,...base().assignments]},expected),/DUPLICATE_SOLVER_ASSIGNMENT/));
test('infeasible result cannot contain assignments',()=>assert.throws(()=>validateSolverResultV1({...base(),status:'INFEASIBLE'},expected),/NON_FEASIBLE_OUTPUT_HAS_ASSIGNMENTS/));

const ruleInput = (changes = {}) => ({
  snapshot: { minimumRestMinutes: 660, maximumWorkMinutesPerRolling7Days: 2880, maximumConsecutiveShiftDays: 6, fairnessWeights: { weekend: 10, night: 10, holiday: 0, preference: 0 }, requiredQualifications: [] },
  employees: [{ id: 'e1', profession: 'NURSE', skills: [], fte: 1, active: true }],
  shifts: [{ id: 's1', startsAt: '2026-11-02T08:00:00Z', endsAt: '2026-11-02T16:00:00Z', localDate: '2026-11-02', dayType: 'WEEKDAY', period: 'DAY', requiredCount: 1, profession: 'NURSE' }],
  lockedAssignments: [], approvedAbsences: [], unavailablePeriods: [], preferences: [],
  ...changes,
});

test('solver contract applies hard-rule evaluation before accepting assignments', () => {
  const accepted = validateSolverResultAgainstRules(base(), expected, ruleInput());
  assert.equal(accepted.result.status, 'FEASIBLE');
  assert.deepEqual(accepted.evaluation.hardViolations, []);
  assert.throws(() => validateSolverResultAgainstRules(base(), expected, ruleInput({ approvedAbsences: [{ employeeId: 'e1', startsAt: '2026-11-02T00:00:00Z', endsAt: '2026-11-03T00:00:00Z' }] })), /SOLVER_HARD_RULE_VIOLATION/);
});

test('solver rule input must match the tenant-scoped employee and shift snapshot', () => {
  assert.throws(() => validateSolverResultAgainstRules(base(), expected, ruleInput({ employees: [] })), /SOLVER_RULE_INPUT_SCOPE_MISMATCH/);
});
