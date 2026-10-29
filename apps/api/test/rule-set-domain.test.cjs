const { test } = require('node:test');
const assert = require('node:assert/strict');
const { validateRuleSetSnapshot, canonicalRuleSetSnapshot, checksumRuleSetSnapshot } = require('../dist/modules/policies/domain/rule-set-policy');

const valid = {
  minimumRestMinutes: 660,
  maximumWorkMinutesPerRolling7Days: 2880,
  maximumConsecutiveShiftDays: 6,
  fairnessWeights: { weekend: 60, night: 40, holiday: 25, preference: 15 },
  requiredQualifications: [
    { profession: 'NURSE', skillCode: 'ICU' },
    { profession: 'DOCTOR', skillCode: 'ATLS' },
  ],
};

test('rule snapshot accepts every documented boundary', () => {
  assert.doesNotThrow(() => validateRuleSetSnapshot({ ...valid, minimumRestMinutes: 0, maximumWorkMinutesPerRolling7Days: 60, maximumConsecutiveShiftDays: 1, fairnessWeights: { weekend: 0, night: 0 }, requiredQualifications: [] }));
  assert.doesNotThrow(() => validateRuleSetSnapshot({ ...valid, minimumRestMinutes: 4320, maximumWorkMinutesPerRolling7Days: 10080, maximumConsecutiveShiftDays: 14, fairnessWeights: { weekend: 100, night: 100 } }));
});

test('rule snapshot rejects values outside each typed range and non-integers', () => {
  for (const input of [
    { ...valid, minimumRestMinutes: -1 }, { ...valid, minimumRestMinutes: 4321 },
    { ...valid, maximumWorkMinutesPerRolling7Days: 59 }, { ...valid, maximumWorkMinutesPerRolling7Days: 10081 },
    { ...valid, maximumConsecutiveShiftDays: 0 }, { ...valid, maximumConsecutiveShiftDays: 15 },
    { ...valid, fairnessWeights: { weekend: -1, night: 10 } }, { ...valid, fairnessWeights: { weekend: 101, night: 10 } },
    { ...valid, minimumRestMinutes: 660.5 }, { ...valid, fairnessWeights: { weekend: 10, night: '10' } },
  ]) assert.throws(() => validateRuleSetSnapshot(input), /RULE_SET_/);
});

test('rule snapshot rejects unknown keys, malformed qualifications, and duplicate pairs', () => {
  assert.throws(() => validateRuleSetSnapshot({ ...valid, legalCompliant: true }), /RULE_SET_FIELDS_INVALID/);
  assert.throws(() => validateRuleSetSnapshot({ ...valid, fairnessWeights: { weekend: 60, night: 40, holiday: 25 } }), /RULE_SET_FAIRNESS_FIELDS_INVALID/);
  assert.throws(() => validateRuleSetSnapshot({ ...valid, requiredQualifications: [{ profession: 'OTHER', skillCode: 'bad<script>' }] }), /RULE_SET_SKILL_CODE_INVALID/);
  assert.throws(() => validateRuleSetSnapshot({ ...valid, requiredQualifications: [{ profession: 'UNKNOWN', skillCode: 'ICU' }] }), /RULE_SET_PROFESSION_INVALID/);
  assert.throws(() => validateRuleSetSnapshot({ ...valid, requiredQualifications: [{ profession: 'NURSE', skillCode: 'ICU' }, { profession: 'NURSE', skillCode: 'icu' }] }), /RULE_SET_QUALIFICATION_DUPLICATE/);
});

test('rule snapshot trims and uppercases skill codes and sorts qualification pairs', () => {
  const actual = validateRuleSetSnapshot({ ...valid, requiredQualifications: [
    { profession: 'NURSE', skillCode: ' icu ' },
    { profession: 'DOCTOR', skillCode: 'atls' },
  ] });
  assert.deepEqual(actual.requiredQualifications, [
    { profession: 'DOCTOR', skillCode: 'ATLS' },
    { profession: 'NURSE', skillCode: 'ICU' },
  ]);
});

test('rule qualifications accept human-readable Turkish labels and normalize them consistently', () => {
  const actual = validateRuleSetSnapshot({ ...valid, requiredQualifications: [
    { profession: 'NURSE', skillCode: ' Yoğun   bakım ' },
  ] });
  assert.deepEqual(actual.requiredQualifications, [{ profession: 'NURSE', skillCode: 'YOĞUN BAKIM' }]);
});

test('version 1 snapshots remain verifiable while version 2 includes all soft objective weights', () => {
  const { verifyRuleSetVersion } = require('../dist/modules/policies/domain/rule-set-policy');
  const version1 = { minimumRestMinutes: 660, maximumWorkMinutesPerRolling7Days: 2880, maximumConsecutiveShiftDays: 6, fairnessWeights: { weekend: 60, night: 40 }, requiredQualifications: [] };
  const legacy = { schemaVersion: 1, checksum: checksumRuleSetSnapshot(version1, 1), snapshot: version1, version: 1, organizationId: 'workspace-a' };
  assert.deepEqual(verifyRuleSetVersion(legacy).snapshot, validateRuleSetSnapshot(version1, 1));
  const current = validateRuleSetSnapshot(valid, 2);
  assert.deepEqual(current.fairnessWeights, { weekend: 60, night: 40, holiday: 25, preference: 15 });
  assert.throws(() => verifyRuleSetVersion({ ...legacy, snapshot: { ...version1, minimumRestMinutes: 30 } }), /RULE_SET_CHECKSUM_INVALID/);
});

test('rule snapshots are deeply immutable after validation', () => {
  const snapshot = validateRuleSetSnapshot(valid, 2);
  assert.equal(Object.isFrozen(snapshot), true);
  assert.equal(Object.isFrozen(snapshot.fairnessWeights), true);
  assert.equal(Object.isFrozen(snapshot.requiredQualifications), true);
});

test('canonical snapshot and checksum are stable and change when policy values change', () => {
  const first = validateRuleSetSnapshot(valid);
  const reordered = validateRuleSetSnapshot({ ...valid, requiredQualifications: [...valid.requiredQualifications].reverse() });
  assert.equal(canonicalRuleSetSnapshot(first), canonicalRuleSetSnapshot(reordered));
  assert.equal(checksumRuleSetSnapshot(first), checksumRuleSetSnapshot(reordered));
  assert.match(checksumRuleSetSnapshot(first), /^[a-f0-9]{64}$/);
  assert.notEqual(checksumRuleSetSnapshot(first), checksumRuleSetSnapshot(validateRuleSetSnapshot({ ...valid, fairnessWeights: { ...valid.fairnessWeights, night: 50 } })));
});
