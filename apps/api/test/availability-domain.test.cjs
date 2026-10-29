const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  assertValidPeriod,
  periodsOverlap,
  assertLeaveDoesNotConflict,
  assertValidPreference,
  buildSolverAvailability,
} = require('../dist/modules/availability/domain/availability-policy');

const period = (startsAt, endsAt) => ({ startsAt: new Date(startsAt), endsAt: new Date(endsAt) });

test('availability periods use valid half-open UTC intervals', () => {
  assert.doesNotThrow(() => assertValidPeriod(new Date('2026-11-01T00:00:00Z'), new Date('2026-11-02T00:00:00Z')));
  assert.throws(() => assertValidPeriod(new Date('bad'), new Date('2026-11-02T00:00:00Z')), /AVAILABILITY_PERIOD_INVALID/);
  assert.throws(() => assertValidPeriod(new Date('2026-11-02T00:00:00Z'), new Date('2026-11-02T00:00:00Z')), /AVAILABILITY_PERIOD_INVALID/);
});

test('adjacent intervals do not overlap but intersecting intervals do', () => {
  assert.equal(periodsOverlap(period('2026-11-01T00:00:00Z', '2026-11-02T00:00:00Z'), period('2026-11-02T00:00:00Z', '2026-11-03T00:00:00Z')), false);
  assert.equal(periodsOverlap(period('2026-11-01T00:00:00Z', '2026-11-02T00:00:00Z'), period('2026-11-01T23:00:00Z', '2026-11-03T00:00:00Z')), true);
});

test('leave conflicts ignore rejected requests and reject active overlapping requests', () => {
  const candidate = { employeeId: 'e1', ...period('2026-11-01T00:00:00Z', '2026-11-04T00:00:00Z') };
  assert.doesNotThrow(() => assertLeaveDoesNotConflict(candidate, [
    { ...candidate, startsAt: new Date('2026-11-02T00:00:00Z'), status: 'REJECTED' },
  ]));
  assert.throws(() => assertLeaveDoesNotConflict(candidate, [
    { ...candidate, startsAt: new Date('2026-11-02T00:00:00Z'), status: 'REQUESTED' },
  ]), /LEAVE_PERIOD_CONFLICT/);
});

test('preference weight accepts only integers from one through five', () => {
  for (const weight of [1, 2, 3, 4, 5]) assert.doesNotThrow(() => assertValidPreference('DAY', weight));
  for (const weight of [0, 6, 1.5, NaN]) assert.throws(() => assertValidPreference('DAY', weight), /AVAILABILITY_PREFERENCE_INVALID/);
  assert.throws(() => assertValidPreference('ANYTIME', 3), /AVAILABILITY_PREFERENCE_INVALID/);
});

test('solver projection exposes approved leave and unavailable periods as hard blocks and preferences as weighted objectives', () => {
  const approved = { employeeId: 'e1', ...period('2026-11-01T00:00:00Z', '2026-11-02T00:00:00Z'), status: 'APPROVED', leaveType: 'PERSONAL' };
  const pending = { ...approved, status: 'REQUESTED' };
  const unavailable = { employeeId: 'e1', ...period('2026-11-03T00:00:00Z', '2026-11-04T00:00:00Z'), kind: 'UNAVAILABLE' };
  const preference = { employeeId: 'e1', ...period('2026-11-05T00:00:00Z', '2026-11-06T00:00:00Z'), kind: 'PREFERENCE', preferenceCode: 'NIGHT', weight: 4 };
  const result = buildSolverAvailability([approved, pending], [unavailable, preference]);
  assert.deepEqual(result.approvedAbsences, [{ employeeId: 'e1', startsAt: approved.startsAt, endsAt: approved.endsAt }]);
  assert.deepEqual(result.unavailablePeriods, [{ employeeId: 'e1', startsAt: unavailable.startsAt, endsAt: unavailable.endsAt }]);
  assert.deepEqual(result.preferences, [{ employeeId: 'e1', code: 'NIGHT', startsAt: preference.startsAt, endsAt: preference.endsAt, weight: 4 }]);
});
