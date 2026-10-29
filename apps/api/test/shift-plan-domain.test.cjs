const { test } = require('node:test');
const assert = require('node:assert/strict');
const { validateShiftType, validateNeedRule, dailyNeedRules } = require('../dist/modules/scheduling/domain/shift-plan-policy');

test('shift times accept 8, 12, and 24 hours plus a valid custom duration', () => {
  for (const durationMinutes of [480, 720, 1440, 555]) {
    assert.doesNotThrow(() => validateShiftType({ startMinute: 1380, durationMinutes }));
  }
  assert.throws(() => validateShiftType({ startMinute: 1440, durationMinutes: 480 }), /SHIFT_TIME_INVALID/);
  assert.throws(() => validateShiftType({ startMinute: 0, durationMinutes: 59 }), /SHIFT_TIME_INVALID/);
  assert.throws(() => validateShiftType({ startMinute: 0, durationMinutes: 1441 }), /SHIFT_TIME_INVALID/);
});

test('need rules validate count, profession, weekday scope and normalized skill code', () => {
  assert.doesNotThrow(() => validateNeedRule({ dayType: 'WEEKDAY', weekday: 1, requiredCount: 99, profession: 'NURSE', requiredSkillCode: 'icu-1' }));
  assert.throws(() => validateNeedRule({ dayType: 'WEEKDAY', weekday: 6, requiredCount: 1, profession: 'NURSE' }), /SHIFT_NEED_WEEKDAY_INVALID/);
  assert.throws(() => validateNeedRule({ dayType: 'HOLIDAY', weekday: 1, requiredCount: 1, profession: 'NURSE' }), /SHIFT_NEED_WEEKDAY_INVALID/);
  assert.throws(() => validateNeedRule({ dayType: 'WEEKEND', weekday: 0, requiredCount: 1, profession: 'NURSE' }), /SHIFT_NEED_WEEKDAY_INVALID/);
  assert.throws(() => validateNeedRule({ dayType: 'WEEKDAY', requiredCount: 0, profession: 'NURSE' }), /SHIFT_NEED_COUNT_INVALID/);
  assert.throws(() => validateNeedRule({ dayType: 'WEEKDAY', requiredCount: 1, profession: 'NURSE', requiredSkillCode: 'unsupported skill!' }), /SHIFT_SKILL_CODE_INVALID/);
});

test('need rules accept human-readable qualification and unit labels', () => {
  assert.doesNotThrow(() => validateNeedRule({ dayType: 'WEEKDAY', requiredCount: 1, profession: 'NURSE', requiredSkillCode: 'Yoğun bakım' }));
});

test('daily projection uses specific weekday rules instead of generic rules and holiday rules instead of regular rules', () => {
  const rules = [
    { id: 'weekday-general', dayType: 'WEEKDAY', weekday: null, shiftTypeId: 'day', requiredCount: 4, profession: 'NURSE', requiredSkillCode: null, active: true },
    { id: 'monday-override', dayType: 'WEEKDAY', weekday: 1, shiftTypeId: 'day', requiredCount: 6, profession: 'NURSE', requiredSkillCode: null, active: true },
    { id: 'weekend-general', dayType: 'WEEKEND', weekday: null, shiftTypeId: 'day', requiredCount: 3, profession: 'NURSE', requiredSkillCode: null, active: true },
    { id: 'holiday-rule', dayType: 'HOLIDAY', weekday: null, shiftTypeId: 'day', requiredCount: 8, profession: 'NURSE', requiredSkillCode: null, active: true },
  ];
  const actual = dailyNeedRules(rules, ['2026-11-01'], '2026-10-31', '2026-11-02');
  assert.deepEqual(actual.map(({ localDate, ruleId, requiredCount }) => [localDate, ruleId, requiredCount]), [
    ['2026-10-31', 'weekend-general', 3],
    ['2026-11-01', 'holiday-rule', 8],
    ['2026-11-02', 'monday-override', 6],
  ]);
});

test('holiday without holiday rules falls back to weekday or weekend requirements', () => {
  const rules = [{ id: 'weekday', dayType: 'WEEKDAY', weekday: null, shiftTypeId: 'day', requiredCount: 2, profession: 'DOCTOR', requiredSkillCode: null, active: true }];
  const actual = dailyNeedRules(rules, ['2026-11-02'], '2026-11-02', '2026-11-02');
  assert.equal(actual.length, 1);
  assert.equal(actual[0].ruleId, 'weekday');
  assert.equal(actual[0].isHoliday, true);
});
