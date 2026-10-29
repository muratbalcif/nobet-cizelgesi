const { test } = require('node:test');
const assert = require('node:assert/strict');
const { validateScheduleForPublication } = require('../dist/modules/scheduling/domain/schedule-publication-policy');

function fixture() {
  return {
    policy: { minimumRestMinutes: 660, maximumWorkMinutesPerRolling7Days: 2880, maximumConsecutiveShiftDays: 3, requiredQualifications: [] },
    employees: [
      { id: 'staff-a', active: true, profession: 'NURSE', fte: 1, skills: ['ACLS'] },
      { id: 'staff-b', active: true, profession: 'NURSE', fte: 1, skills: ['ACLS'] },
    ],
    shifts: [
      { id: 'shift-a', startsAt: '2026-11-02T08:00:00Z', endsAt: '2026-11-02T16:00:00Z', localDate: '2026-11-02', period: 'DAY', profession: 'NURSE', requiredCount: 1, requiredSkillCode: 'ACLS' },
    ],
    assignments: [{ employeeId: 'staff-a', shiftId: 'shift-a' }],
    approvedAbsences: [], unavailablePeriods: [],
    publishedDuties: [],
  };
}

test('publication revalidates a complete qualified assignment against the current tenant data', () => {
  assert.deepEqual(validateScheduleForPublication(fixture()), []);
});

test('publication rejects missing/duplicate coverage, inactive or unqualified staff, leave and unavailability', () => {
  const missing = fixture(); missing.assignments = [];
  assert.ok(validateScheduleForPublication(missing).some(({ code }) => code === 'MINIMUM_COVERAGE'));
  const duplicate = fixture(); duplicate.assignments.push({ ...duplicate.assignments[0] });
  assert.ok(validateScheduleForPublication(duplicate).some(({ code }) => code === 'DUPLICATE_ASSIGNMENT'));
  const inactive = fixture(); inactive.employees[0].active = false;
  assert.ok(validateScheduleForPublication(inactive).some(({ code }) => code === 'STAFF_QUALIFICATION'));
  const unqualified = fixture(); unqualified.employees[0].profession = 'DOCTOR';
  assert.ok(validateScheduleForPublication(unqualified).some(({ code }) => code === 'STAFF_QUALIFICATION'));
  const leave = fixture(); leave.approvedAbsences.push({ employeeId: 'staff-a', startsAt: '2026-11-02T12:00:00Z', endsAt: '2026-11-02T20:00:00Z' });
  assert.ok(validateScheduleForPublication(leave).some(({ code }) => code === 'APPROVED_LEAVE'));
  const unavailable = fixture(); unavailable.unavailablePeriods.push({ employeeId: 'staff-a', startsAt: '2026-11-02T12:00:00Z', endsAt: '2026-11-02T20:00:00Z' });
  assert.ok(validateScheduleForPublication(unavailable).some(({ code }) => code === 'UNAVAILABLE_PERIOD'));
});

test('publication checks minimum rest, overlaps, rolling work limits and consecutive duty days with current published duties', () => {
  const overlap = fixture();
  overlap.publishedDuties.push({ employeeId: 'staff-a', startsAt: '2026-11-02T14:00:00Z', endsAt: '2026-11-02T22:00:00Z', localDate: '2026-11-02' });
  assert.ok(validateScheduleForPublication(overlap).some(({ code }) => code === 'NO_OVERLAPPING_SHIFTS'));
  const rest = fixture();
  rest.publishedDuties.push({ employeeId: 'staff-a', startsAt: '2026-11-01T16:00:00Z', endsAt: '2026-11-02T00:00:00Z', localDate: '2026-11-01' });
  assert.ok(validateScheduleForPublication(rest).some(({ code }) => code === 'MINIMUM_REST'));
  const weekly = fixture();
  weekly.policy.maximumWorkMinutesPerRolling7Days = 1000;
  weekly.publishedDuties.push({ employeeId: 'staff-a', startsAt: '2026-10-28T08:00:00Z', endsAt: '2026-10-28T20:00:00Z', localDate: '2026-10-28' });
  assert.ok(validateScheduleForPublication(weekly).some(({ code }) => code === 'MAX_WEEKLY_MINUTES'));
  const consecutive = fixture();
  consecutive.publishedDuties.push(
    { employeeId: 'staff-a', startsAt: '2026-10-31T08:00:00Z', endsAt: '2026-10-31T12:00:00Z', localDate: '2026-10-31' },
    { employeeId: 'staff-a', startsAt: '2026-11-01T08:00:00Z', endsAt: '2026-11-01T12:00:00Z', localDate: '2026-11-01' },
    { employeeId: 'staff-a', startsAt: '2026-11-03T08:00:00Z', endsAt: '2026-11-03T12:00:00Z', localDate: '2026-11-03' },
  );
  consecutive.policy.maximumConsecutiveShiftDays = 2;
  assert.ok(validateScheduleForPublication(consecutive).some(({ code }) => code === 'MAX_CONSECUTIVE_DAYS'));
});
