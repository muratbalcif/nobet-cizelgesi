import assert from 'node:assert/strict';
import test from 'node:test';
import { localDateTimeToIso, temporarySafetyWarning, temporaryStatusLabel } from './temporary-staffing-types';

test('temporary staffing status labels remain separate from home employees', () => {
  assert.equal(temporaryStatusLabel('UNVERIFIED_EXTERNAL'), 'UNVERIFIED_EXTERNAL');
  assert.equal(temporaryStatusLabel('MANUALLY_CONFIRMED'), 'Manuel doğrulandı');
  assert.equal(temporaryStatusLabel('CANCELLED'), 'İptal edildi');
});

test('manual confirmation warning never claims source approval or external checks', () => {
  for (const status of ['UNVERIFIED_EXTERNAL', 'MANUALLY_CONFIRMED', 'CANCELLED'] as const) {
    assert.match(temporarySafetyWarning(status), /kaynak birim/i);
    assert.match(temporarySafetyWarning(status), /çakışma|çizelge/i);
  }
  assert.match(temporarySafetyWarning('UNVERIFIED_EXTERNAL'), /UNVERIFIED_EXTERNAL/);
});

test('local date and time values convert using the workspace timezone and reject nonexistent DST times', () => {
  assert.equal(localDateTimeToIso('2026-11-01T08:00', 'Europe/Istanbul'), '2026-11-01T05:00:00.000Z');
  assert.equal(localDateTimeToIso('2026-03-08T02:30', 'America/Los_Angeles'), undefined);
  assert.equal(localDateTimeToIso('not a date', 'Europe/Istanbul'), undefined);
});
