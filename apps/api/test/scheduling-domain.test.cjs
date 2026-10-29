const { test } = require('node:test');
const assert = require('node:assert/strict');
const { ShiftInterval } = require('../dist/modules/scheduling/domain/shift-interval');
const { assertRevisionTransition } = require('../dist/modules/scheduling/domain/schedule-status');
const { assertNoOverlappingDuty, assertMinimumRest } = require('../dist/modules/scheduling/domain/assignment-policy');
const interval = (start, end) => new ShiftInterval(new Date(start), new Date(end));

test('overnight shift duration uses UTC instants', () => {
  assert.equal(interval('2026-11-01T20:00:00Z', '2026-11-02T08:00:00Z').durationMinutes, 720);
});
test('reject invalid and zero-length intervals', () => {
  assert.throws(() => interval('2026-11-02T08:00:00Z', '2026-11-02T08:00:00Z'), /INVALID_SHIFT_INTERVAL/);
  assert.throws(() => new ShiftInterval(new Date('not a date'), new Date()), /INVALID_SHIFT_INTERVAL/);
});
test('adjacent shifts do not overlap in half-open model', () => {
  assert.equal(interval('2026-11-01T08:00:00Z', '2026-11-01T20:00:00Z')
    .overlaps(interval('2026-11-01T20:00:00Z', '2026-11-02T08:00:00Z')), false);
});
test('overlapping duty for same employee is rejected', () => {
  const first = { employeeId: 'e1', interval: interval('2026-11-01T08:00:00Z', '2026-11-01T20:00:00Z') };
  const second = { employeeId: 'e1', interval: interval('2026-11-01T19:00:00Z', '2026-11-02T07:00:00Z') };
  assert.throws(() => assertNoOverlappingDuty(second, [first]), /EMPLOYEE_SHIFT_OVERLAP/);
  assert.doesNotThrow(() => assertNoOverlappingDuty({ ...second, employeeId: 'e2' }, [first]));
});
test('rest period blocks back-to-back shifts', () => {
  const first = { employeeId: 'e1', interval: interval('2026-11-01T08:00:00Z', '2026-11-01T20:00:00Z') };
  const second = { employeeId: 'e1', interval: interval('2026-11-02T00:00:00Z', '2026-11-02T08:00:00Z') };
  assert.throws(() => assertMinimumRest(second, [first], 720), /INSUFFICIENT_REST/);
  assert.doesNotThrow(() => assertMinimumRest(second, [first], 240));
});
test('published revision never transitions back to draft', () => {
  assertRevisionTransition('READY', 'PUBLISHED');
  assert.throws(() => assertRevisionTransition('PUBLISHED', 'DRAFT'), /INVALID_REVISION_TRANSITION/);
});
