const { test } = require('node:test');
const assert = require('node:assert/strict');
const { evaluateSchedulingRules } = require('../dist/modules/optimization/domain/evaluate-scheduling-rules');

const instant = (day, hour = 8) => new Date(`2026-11-${String(day).padStart(2, '0')}T${String(hour).padStart(2, '0')}:00:00.000Z`);
const snapshot = {
  minimumRestMinutes: 660,
  maximumWorkMinutesPerRolling7Days: 2880,
  maximumConsecutiveShiftDays: 3,
  fairnessWeights: { weekend: 60, night: 40, holiday: 30, preference: 20 },
  requiredQualifications: [],
};
const employee = (id, changes = {}) => ({ id, profession: 'NURSE', skills: ['YOĞUN BAKIM'], fte: 1, active: true, ...changes });
const shift = (id, day, changes = {}) => ({ id, startsAt: instant(day), endsAt: instant(day, 16), localDate: `2026-11-${String(day).padStart(2, '0')}`, dayType: 'WEEKDAY', period: 'DAY', requiredCount: 1, profession: 'NURSE', requiredSkillCode: 'YOĞUN BAKIM', ...changes });
const assignment = (employeeId, shiftId) => ({ employeeId, shiftId });
const input = (changes = {}) => ({
  snapshot,
  employees: [employee('e1'), employee('e2')],
  shifts: [shift('s1', 2)],
  assignments: [assignment('e1', 's1')],
  lockedAssignments: [],
  approvedAbsences: [],
  unavailablePeriods: [],
  preferences: [],
  ...changes,
});

test('hard rules reject overlap, insufficient rest, mismatch and approved leave', () => {
  const shifts = [shift('s1', 2), shift('s2', 2, { startsAt: instant(2, 15), endsAt: instant(2, 23) }), shift('s3', 3)];
  const result = evaluateSchedulingRules(input({
    employees: [employee('e1', { skills: [] })],
    shifts,
    assignments: [assignment('e1', 's1'), assignment('e1', 's2'), assignment('e1', 's3')],
    approvedAbsences: [{ employeeId: 'e1', startsAt: instant(3), endsAt: instant(3, 16) }],
  }));
  assert.ok(result.hardViolations.some(({ code }) => code === 'NO_OVERLAPPING_SHIFTS'));
  assert.ok(result.hardViolations.some(({ code }) => code === 'MINIMUM_REST'));
  assert.ok(result.hardViolations.some(({ code }) => code === 'STAFF_QUALIFICATION'));
  assert.ok(result.hardViolations.some(({ code }) => code === 'APPROVED_LEAVE'));
});

test('hard rules reject unavailability, under-coverage, rolling weekly caps and consecutive days', () => {
  const shifts = [shift('s1', 1), shift('s2', 2), shift('s3', 3), shift('s4', 4), shift('s5', 5, { requiredCount: 2 })];
  const result = evaluateSchedulingRules(input({
    snapshot: { ...snapshot, maximumWorkMinutesPerRolling7Days: 1200, maximumConsecutiveShiftDays: 3 },
    shifts,
    assignments: shifts.map(({ id }) => assignment('e1', id)),
    unavailablePeriods: [{ employeeId: 'e1', startsAt: instant(1), endsAt: instant(1, 16) }],
  }));
  assert.ok(result.hardViolations.some(({ code }) => code === 'UNAVAILABLE_PERIOD'));
  assert.ok(result.hardViolations.some(({ code }) => code === 'MINIMUM_COVERAGE'));
  assert.ok(result.hardViolations.some(({ code }) => code === 'MAX_WEEKLY_MINUTES'));
  assert.ok(result.hardViolations.some(({ code }) => code === 'MAX_CONSECUTIVE_DAYS'));
});

test('soft objectives report weighted night, weekend, holiday and preference fairness deterministically', () => {
  const shifts = [
    shift('s1', 7, { dayType: 'WEEKEND', period: 'NIGHT' }),
    shift('s2', 8, { dayType: 'HOLIDAY', period: 'DAY' }),
  ];
  const result = evaluateSchedulingRules(input({
    shifts,
    assignments: [assignment('e1', 's1'), assignment('e1', 's2')],
    preferences: [{ employeeId: 'e1', code: 'NIGHT', startsAt: instant(7), endsAt: instant(7, 16), weight: 3 }],
  }));
  assert.deepEqual(Object.keys(result.softObjectives), ['NIGHT_BALANCE', 'WEEKEND_BALANCE', 'HOLIDAY_BALANCE', 'STAFF_PREFERENCE']);
  assert.equal(result.softObjectives.NIGHT_BALANCE.weight, 40);
  assert.equal(result.softObjectives.WEEKEND_BALANCE.weight, 60);
  assert.equal(result.softObjectives.HOLIDAY_BALANCE.weight, 30);
  assert.equal(result.softObjectives.STAFF_PREFERENCE.weight, 20);
  assert.ok(result.softObjectives.STAFF_PREFERENCE.satisfiedWeight > 0);
});

test('malformed or foreign inputs fail closed and FTE-zero fairness denominators stay finite', () => {
  assert.throws(() => evaluateSchedulingRules(input({ assignments: [assignment('foreign', 's1')] })), /RULE_ENGINE_EMPLOYEE_UNKNOWN/);
  const result = evaluateSchedulingRules(input({ employees: [employee('e1', { fte: 0 }), employee('e2')] }));
  for (const objective of Object.values(result.softObjectives)) assert.ok(Number.isFinite(objective.penalty));
});
