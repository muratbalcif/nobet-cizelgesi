import assert from 'node:assert/strict';
import test from 'node:test';
import {
  calendarMonthDates,
  calendarWeekDates,
  filterCalendarItems,
  groupCalendarItemsByLocalDate,
  revisionStatusLabel,
  verificationStatusLabel,
} from './schedule-calendar-types';

const items = [
  { localDate: '2026-11-02', shiftId: 's1', shiftTypeId: 'day', assignments: [{ employeeId: 'e1' }], openCount: 1, warningCodes: [] },
  { localDate: '2026-11-03', shiftId: 's2', shiftTypeId: 'night', assignments: [{ employeeId: 'e2' }], openCount: 0, warningCodes: ['UNVERIFIED_EXTERNAL'] },
];

test('month calendar has six Monday-first weeks in local ISO dates', () => {
  const dates = calendarMonthDates(2026, 11, 'Europe/Istanbul');
  assert.equal(dates.length, 42);
  assert.equal(dates[0], '2026-10-26');
  assert.equal(dates[5], '2026-10-31');
  assert.equal(dates[6], '2026-11-01');
  assert.equal(dates[41], '2026-12-06');
  assert.throws(() => calendarMonthDates(2026, 11, 'Not/AZone'), /SCHEDULE_CALENDAR_TIMEZONE_INVALID/);
});

test('week view starts Monday and includes exactly seven dates', () => {
  assert.deepEqual(calendarWeekDates('2026-11-04'), [
    '2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05', '2026-11-06', '2026-11-07', '2026-11-08',
  ]);
});

test('employee and shift filters compose and empty days remain available to the grid', () => {
  assert.deepEqual(filterCalendarItems(items, 'e2', 'night').map(({ shiftId }) => shiftId), ['s2']);
  assert.deepEqual(filterCalendarItems(items, 'e1', 'night'), []);
  assert.deepEqual([...groupCalendarItemsByLocalDate(items).keys()], ['2026-11-02', '2026-11-03']);
  assert.equal(filterCalendarItems([], null, null).length, 0);
});

test('revision and external verification states have clear Turkish labels', () => {
  assert.equal(revisionStatusLabel('PUBLISHED'), 'Yayımlandı');
  assert.equal(revisionStatusLabel('GENERATING'), 'Oluşturuluyor');
  assert.equal(verificationStatusLabel('UNVERIFIED_EXTERNAL'), 'Doğrulanmamış dış görevlendirme');
});
