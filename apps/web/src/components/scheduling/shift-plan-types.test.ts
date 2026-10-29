import assert from 'node:assert/strict';
import test from 'node:test';
import { calendarDates, dayTypeLabel, durationLabel, groupNeedsByDate, minuteLabel, monthRange, professionLabel } from './shift-plan-types';

test('planning calendar uses inclusive local-date months and Monday-first dates', () => {
  assert.deepEqual(monthRange(2026, 10), { from: '2026-11-01', to: '2026-11-30' });
  assert.deepEqual(calendarDates(2026, 10).slice(0, 2), ['2026-10-26', '2026-10-27']);
  assert.equal(calendarDates(2026, 10).length, 42);
});

test('shift times, need categories and professions have Turkish labels', () => {
  assert.equal(minuteLabel(510), '08:30');
  assert.equal(durationLabel(480), '8 saat');
  assert.equal(durationLabel(555), '9 saat 15 dk');
  assert.equal(dayTypeLabel('WEEKEND'), 'Hafta sonu');
  assert.equal(professionLabel('MIDWIFE'), 'Ebe');
});

test('daily need records group under their exact ISO local date', () => {
  type NeedRecord = { localDate: string; ruleId: string; isHoliday: boolean };
  const grouped = groupNeedsByDate([
    { localDate: '2026-11-01', ruleId: 'holiday', isHoliday: true },
    { localDate: '2026-11-02', ruleId: 'weekday', isHoliday: false },
    { localDate: '2026-11-01', ruleId: 'holiday-2', isHoliday: true },
  ] as NeedRecord[]);
  assert.deepEqual(grouped.get('2026-11-01')?.map((item) => item.ruleId), ['holiday', 'holiday-2']);
  assert.equal(grouped.get('2026-11-02')?.[0].isHoliday, false);
});
