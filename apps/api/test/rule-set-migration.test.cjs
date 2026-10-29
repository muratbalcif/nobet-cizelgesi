const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const migrationPath = join(__dirname, '../prisma/migrations/20261029200000_rule_set_versions/migration.sql');
const schemaPath = join(__dirname, '../prisma/schema.prisma');

test('rule set version migration is additive and enforces workspace-scoped append-only version keys', () => {
  const sql = readFileSync(migrationPath, 'utf8');
  assert.match(sql, /CREATE TABLE "RuleSet"/);
  assert.match(sql, /CREATE TABLE "RuleSetVersion"/);
  assert.match(sql, /FOREIGN KEY \("ruleSetId", "organizationId"\) REFERENCES "RuleSet"\("id", "organizationId"\)/);
  assert.match(sql, /UNIQUE INDEX "RuleSetVersion_ruleSetId_version_key"\s+ON "RuleSetVersion"\("ruleSetId", "version"\)/);
  assert.match(sql, /version_check.*version.*> 0/s);
  assert.match(sql, /schemaVersion_check.*schemaVersion.*= 1/s);
  assert.match(sql, /checksum_format_check.*checksum.*\{64\}/s);
  assert.match(sql, /CHECK \("currentVersion" >= 0\)/);
  assert.doesNotMatch(sql, /^\s*(?:DROP|DELETE|TRUNCATE|UPDATE)\b/im);

  const schema = readFileSync(schemaPath, 'utf8');
  assert.match(schema, /model RuleSet \{/);
  assert.match(schema, /model RuleSetVersion \{/);
  assert.match(schema, /rules\s+RuleConfiguration\[\]/);
  assert.match(schema, /model RuleConfiguration \{/);
});
