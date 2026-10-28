const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  normalizeSkillCodes,
  assertValidFte,
  parseEmployeePage,
} = require('../dist/modules/workforce/domain/employee-data');

test('skill codes normalize, deduplicate, and sort deterministically', () => {
  assert.deepEqual(normalizeSkillCodes(['  acls ', 'BLS', 'ACLS', 'triage-level-2']), [
    'ACLS', 'BLS', 'TRIAGE-LEVEL-2',
  ]);
});

test('skill codes reject values outside the allowed format', () => {
  assert.throws(() => normalizeSkillCodes(['ACLS', 'ICU RN']), /INVALID_SKILL_CODE/);
  assert.throws(() => normalizeSkillCodes(['']), /INVALID_SKILL_CODE/);
  assert.throws(() => normalizeSkillCodes(['a'.repeat(65)]), /INVALID_SKILL_CODE/);
});

test('FTE accepts the configured inclusive range with two decimal places', () => {
  assert.doesNotThrow(() => assertValidFte(0.01));
  assert.doesNotThrow(() => assertValidFte(0.5));
  assert.doesNotThrow(() => assertValidFte(1));
});

test('FTE rejects values outside range or precision', () => {
  for (const value of [0, -0.1, 1.01, 0.555, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.throws(() => assertValidFte(value), /INVALID_FTE/);
  }
});

test('employee pagination clamps nothing and returns a stable offset', () => {
  assert.deepEqual(parseEmployeePage(3, 25), { page: 3, pageSize: 25, skip: 50 });
  assert.deepEqual(parseEmployeePage(1, 100), { page: 1, pageSize: 100, skip: 0 });
  for (const [page, pageSize] of [[0, 10], [1.5, 10], [1, 0], [1, 101], [1, 2.5]]) {
    assert.throws(() => parseEmployeePage(page, pageSize), /INVALID_PAGINATION/);
  }
});
