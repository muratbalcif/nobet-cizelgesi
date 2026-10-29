const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  validateTemporaryPeriod,
  canTransitionTemporaryRequest,
  temporaryVerificationWarning,
} = require('../dist/modules/temporary-staffing/domain/temporary-staffing-policy');

test('temporary periods require explicit offsets and normalize to UTC instants', () => {
  const period = validateTemporaryPeriod('2026-11-01T08:00:00+03:00', '2026-11-01T16:00:00+03:00');
  assert.equal(period.startsAt.toISOString(), '2026-11-01T05:00:00.000Z');
  assert.equal(period.endsAt.toISOString(), '2026-11-01T13:00:00.000Z');
  assert.throws(() => validateTemporaryPeriod('2026-11-01T08:00:00', '2026-11-01T16:00:00Z'), /TEMPORARY_PERIOD_INVALID/);
});

test('temporary periods reject impossible dates, non-positive intervals, and intervals over 93 days', () => {
  assert.throws(() => validateTemporaryPeriod('2026-02-30T08:00:00Z', '2026-02-30T16:00:00Z'), /TEMPORARY_PERIOD_INVALID/);
  assert.throws(() => validateTemporaryPeriod('2026-11-01T16:00:00Z', '2026-11-01T16:00:00Z'), /TEMPORARY_PERIOD_INVALID/);
  assert.throws(() => validateTemporaryPeriod('2026-11-01T00:00:00Z', '2027-02-03T00:00:00Z'), /TEMPORARY_PERIOD_INVALID/);
});

test('temporary requests allow only manual confirmation or cancellation and do not claim source validation', () => {
  assert.equal(canTransitionTemporaryRequest('UNVERIFIED_EXTERNAL', 'MANUALLY_CONFIRMED'), true);
  assert.equal(canTransitionTemporaryRequest('UNVERIFIED_EXTERNAL', 'CANCELLED'), true);
  assert.equal(canTransitionTemporaryRequest('MANUALLY_CONFIRMED', 'CANCELLED'), true);
  assert.equal(canTransitionTemporaryRequest('CANCELLED', 'MANUALLY_CONFIRMED'), false);
  assert.equal(canTransitionTemporaryRequest('MANUALLY_CONFIRMED', 'UNVERIFIED_EXTERNAL'), false);
  assert.match(temporaryVerificationWarning('UNVERIFIED_EXTERNAL'), /UNVERIFIED_EXTERNAL/);
  assert.match(temporaryVerificationWarning('UNVERIFIED_EXTERNAL'), /kaynak birim|kaynak birimden/i);
  assert.match(temporaryVerificationWarning('MANUALLY_CONFIRMED'), /kaynak birim|kaynak birimden/i);
});
