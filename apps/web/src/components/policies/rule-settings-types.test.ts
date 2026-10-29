import assert from 'node:assert/strict';
import test from 'node:test';
import {
  formatMinutesAsHours,
  formatRuleVersionDate,
  formFromSnapshot,
  normalizeSkillCode,
  parseRuleSettingsForm,
  ruleSettingsDisclaimer,
  sortRuleSetVersions,
  type RuleSetSnapshot,
  type RuleSetVersion,
} from './rule-settings-types';

const snapshot: RuleSetSnapshot = {
  minimumRestMinutes: 660,
  maximumWorkMinutesPerRolling7Days: 2880,
  maximumConsecutiveShiftDays: 6,
  fairnessWeights: { weekend: 60, night: 40 },
  requiredQualifications: [{ profession: 'NURSE', skillCode: 'ICU' }],
};

test('form uses exact minute values and rejects out-of-range or fractional-minute hour values', () => {
  assert.equal(formatMinutesAsHours(660), '11');
  assert.equal(formatMinutesAsHours(495), '8.25');
  const valid = parseRuleSettingsForm({ minimumRestHours: '11', maximumWorkHoursPerRolling7Days: '48', maximumConsecutiveShiftDays: '6', weekendWeight: '60', nightWeight: '40', holidayWeight: '25', preferenceWeight: '15', requiredQualifications: [] });
  assert.equal(valid?.minimumRestMinutes, 660);
  assert.equal(valid?.maximumWorkMinutesPerRolling7Days, 2880);
  assert.deepEqual(valid?.fairnessWeights, { weekend: 60, night: 40, holiday: 25, preference: 15 });
  assert.equal(parseRuleSettingsForm({ minimumRestHours: '72.001', maximumWorkHoursPerRolling7Days: '48', maximumConsecutiveShiftDays: '6', weekendWeight: '60', nightWeight: '40', holidayWeight: '0', preferenceWeight: '0', requiredQualifications: [] }), undefined);
  assert.equal(parseRuleSettingsForm({ minimumRestHours: '0.001', maximumWorkHoursPerRolling7Days: '48', maximumConsecutiveShiftDays: '6', weekendWeight: '60', nightWeight: '40', holidayWeight: '0', preferenceWeight: '0', requiredQualifications: [] }), undefined);
});

test('skill and unit label normalization trims and uppercases readable labels', () => {
  assert.equal(normalizeSkillCode(' icu-1 '), 'ICU-1');
  assert.equal(normalizeSkillCode(' Yoğun   bakım '), 'YOĞUN BAKIM');
  assert.equal(normalizeSkillCode(''), undefined);
});

test('form preloads an immutable version and refuses duplicate or invalid qualification pairs', () => {
  const form = formFromSnapshot(snapshot);
  assert.equal(form.minimumRestHours, '11');
  assert.equal(form.maximumWorkHoursPerRolling7Days, '48');
  assert.deepEqual(parseRuleSettingsForm(form), { ...snapshot, fairnessWeights: { weekend: 60, night: 40, holiday: 0, preference: 0 } });
  const duplicate = { ...form, requiredQualifications: [{ profession: 'NURSE' as const, skillCode: 'ICU' }, { profession: 'NURSE' as const, skillCode: ' icu ' }] };
  assert.equal(parseRuleSettingsForm(duplicate), undefined);
  assert.equal(parseRuleSettingsForm({ ...form, weekendWeight: '101' }), undefined);
});

test('history is newest-first and timestamps render a useful localized label', () => {
  const version = (number: number, createdAt: string): RuleSetVersion => ({ id: `id-${number}`, ruleSetId: 'set', organizationId: 'workspace', version: number, schemaVersion: 1, checksum: 'a'.repeat(64), snapshot, createdBy: 'actor', createdAt });
  const sorted = sortRuleSetVersions([version(1, '2026-10-28T08:00:00.000Z'), version(2, '2026-10-29T08:00:00.000Z')]);
  assert.deepEqual(sorted.map((item) => item.version), [2, 1]);
  assert.match(formatRuleVersionDate(sorted[0]!.createdAt), /2026|29|Eki/);
});

test('rules UI explains that local policy values do not guarantee legal compliance or credential verification', () => {
  assert.match(ruleSettingsDisclaimer, /mevzuat.*otomatik.*garanti/i);
  assert.match(ruleSettingsDisclaimer, /yetkinlik.*etiketleri.*belge/i);
});
