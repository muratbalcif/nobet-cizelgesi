const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const migrationPath = join(__dirname, '../prisma/migrations/20261029180000_temporary_staffing/migration.sql');
const indexMigrationPath = join(__dirname, '../prisma/migrations/20261029183000_temporary_staffing_index_names/migration.sql');

test('temporary staffing migration is additive and tenant scoped', () => {
  const sql = readFileSync(migrationPath, 'utf8');
  assert.match(sql, /CREATE TYPE "TemporaryStaffingStatus"/);
  assert.match(sql, /CREATE TYPE "TemporaryStaffingReason"/);
  assert.match(sql, /CREATE TABLE "ExternalPerson"/);
  assert.match(sql, /CREATE TABLE "TemporaryStaffingRequest"/);
  assert.match(sql, /FOREIGN KEY \("externalPersonId", "organizationId"\) REFERENCES "ExternalPerson"\("id", "organizationId"\)/);
  assert.match(sql, /startsAt.*endsAt/s);
  assert.doesNotMatch(sql, /^\s*(?:DROP|DELETE|TRUNCATE|UPDATE)\b/im);
  const indexMigration = readFileSync(indexMigrationPath, 'utf8');
  assert.match(indexMigration, /ALTER INDEX \"TemporaryStaffingRequest_organizationId_externalPersonId_starts\"\s+RENAME TO \"TemporaryStaffingRequest_organizationId_externalPersonId_st_idx\"/);
  assert.match(indexMigration, /ALTER INDEX \"TemporaryStaffingRequest_organizationId_status_startsAt_endsAt_\"\s+RENAME TO \"TemporaryStaffingRequest_organizationId_status_startsAt_end_idx\"/);
  assert.doesNotMatch(indexMigration, /^\s*(?:DROP|DELETE|TRUNCATE|UPDATE)\b/im);
});
