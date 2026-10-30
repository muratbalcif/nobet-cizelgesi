const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const source = readFileSync(join(__dirname, '../prisma/migrations/20261030220000_gp_03_job_categories/migration.sql'),'utf8');
test('tenant-scoped job categories and both composite tenant FKs exist', () => {
  assert.match(source,/CREATE TABLE "JobCategory"/);
  assert.match(source,/UNIQUE INDEX "JobCategory_organizationId_code_key"/);
  assert.match(source,/UNIQUE INDEX "JobCategory_id_organizationId_key"/);
  assert.match(source,/FOREIGN KEY \("jobCategoryId", "organizationId"\) REFERENCES "JobCategory"\("id", "organizationId"\)/);
  const count = source.match(/FOREIGN KEY \("jobCategoryId", "organizationId"\)/g) ?? [];
  assert.equal(count.length,2);
});
test('legacy professions remain intact and deterministic tenant mapping is additive', () => {
  assert.match(source,/ALTER TABLE "Employee" ALTER COLUMN "profession" DROP NOT NULL/);
  assert.match(source,/ALTER TABLE "ShiftNeedRule" ALTER COLUMN "profession" DROP NOT NULL/);
  for (const code of ['DOCTOR','NURSE','MIDWIFE','TECHNICIAN','OTHER']) assert.ok(source.includes(`'${code}'`));
  assert.match(source,/e\."jobCategoryId" IS NULL/);
  assert.match(source,/r\."jobCategoryId" IS NULL/);
  assert.match(source,/ON CONFLICT \("organizationId", "code"\) DO NOTHING/);
  assert.doesNotMatch(source,/\b(?:DROP TABLE|TRUNCATE|DELETE FROM|DROP COLUMN)\b/i);
});
