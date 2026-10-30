const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const migration = readFileSync(join(__dirname, '../prisma/migrations/20261030210000_gp_02_industry_profiles/migration.sql'), 'utf8');

test('GP-02 creates sector catalog without destructive changes to existing tenant rows', () => {
  assert.match(migration, /CREATE TABLE "IndustryProfile"/);
  assert.match(migration, /ALTER TABLE "Organization" ADD COLUMN "industryProfileId" TEXT/);
  assert.match(migration, /FOREIGN KEY \("industryProfileId"\) REFERENCES "IndustryProfile"/);
  assert.match(migration, /ON DELETE RESTRICT/);
  assert.doesNotMatch(migration, /\b(?:DROP|TRUNCATE|DELETE|UPDATE)\b/i);
  assert.doesNotMatch(migration, /ALTER TABLE "Organization" ALTER COLUMN "industryProfileId" SET NOT NULL/i);
});

test('GP-02 seed contains all supported initial sectors and legacy healthcare code', () => {
  for (const code of ['HEALTHCARE', 'SECURITY', 'PUBLIC_SERVICES', 'MANUFACTURING', 'RETAIL_SERVICES', 'CUSTOM']) {
    assert.ok(migration.includes(`'${code}'`), code);
  }
});
