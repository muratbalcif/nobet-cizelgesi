const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const schemaPath = path.join(__dirname, '../prisma/schema.prisma');
const migrationsPath = path.join(__dirname, '../prisma/migrations');

test('employee import receipt is additive, tenant-scoped, and safe to replay', () => {
  const schema = fs.readFileSync(schemaPath, 'utf8');
  const model = schema.match(/model EmployeeImportReceipt \{([\s\S]*?)\n\}/u)?.[1];
  assert.ok(model, 'Prisma schema must define EmployeeImportReceipt');
  assert.match(model, /organizationId\s+String/u);
  assert.match(model, /idempotencyKey\s+String/u);
  assert.match(model, /contentHash\s+String/u);
  assert.match(model, /result\s+Json/u);
  assert.match(model, /@@unique\(\[organizationId, idempotencyKey\]\)/u);
  assert.match(model, /@@index\(\[organizationId, createdAt\]\)/u);

  const directories = fs.readdirSync(migrationsPath).filter((name) => name.endsWith('_employee_import_receipts'));
  assert.equal(directories.length, 1, 'one additive receipt migration is expected');
  const sql = fs.readFileSync(path.join(migrationsPath, directories[0], 'migration.sql'), 'utf8');
  assert.match(sql, /CREATE TABLE "EmployeeImportReceipt"/u);
  assert.match(sql, /CREATE UNIQUE INDEX[\s\S]*?ON "EmployeeImportReceipt"\("organizationId", "idempotencyKey"\)/u);
  assert.match(sql, /FOREIGN KEY \("organizationId"\)/u);
  assert.doesNotMatch(sql, /\b(DROP|TRUNCATE|DELETE FROM)\b/iu, 'migration must not delete existing data');
});
