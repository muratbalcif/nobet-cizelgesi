import { test } from 'node:test';
import assert from 'node:assert/strict';
import { availabilityErrorMessage, calendarGridDays, isPeriodOnUtcDay, leaveStatusLabel, monthRange } from './availability-types';
import { ApiProblemError } from '@/shared/api/api-error';

test('month range is UTC, half-open and covers exactly the selected month', () => {
  assert.deepEqual(monthRange(2026, 10), { from: '2026-11-01T00:00:00.000Z', to: '2026-12-01T00:00:00.000Z' });
});

test('calendar grid starts on Monday and always contains six complete weeks', () => {
  const days = calendarGridDays(2026, 10);
  assert.equal(days.length, 42);
  assert.equal(days[0].getUTCDay(), 1);
  assert.equal(days.at(-1)?.getUTCDay(), 0);
});

test('periods include intersected calendar days and exclude exclusive end day', () => {
  const period = { startsAt: '2026-11-01T12:00:00.000Z', endsAt: '2026-11-03T00:00:00.000Z' };
  assert.equal(isPeriodOnUtcDay(period, new Date('2026-11-01T00:00:00.000Z')), true);
  assert.equal(isPeriodOnUtcDay(period, new Date('2026-11-02T00:00:00.000Z')), true);
  assert.equal(isPeriodOnUtcDay(period, new Date('2026-11-03T00:00:00.000Z')), false);
});

test('leave statuses and conflict errors have Turkish calendar labels', () => {
  assert.equal(leaveStatusLabel('REQUESTED'), 'Onay bekliyor');
  assert.equal(leaveStatusLabel('APPROVED'), 'Onaylandı');
  assert.equal(availabilityErrorMessage(new ApiProblemError(409, 'LEAVE_PERIOD_CONFLICT')), 'Bu tarih aralığında aynı personelin başka bir izin kaydı var.');
  assert.equal(availabilityErrorMessage(new ApiProblemError(409, 'AVAILABILITY_PERIOD_CONFLICT')), 'Bu tarih aralığı için aynı türde uygunluk kaydı zaten var.');
});
