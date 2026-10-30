import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isApprovedHistoricalMismatch, sha256 } from './check-prisma-migration-integrity.mjs';
import { assertNoDuplicateGroups } from './check-prisma-migration-preflight.mjs';

test('known historical checksum mismatch is accepted only with the exact dependent migration', () => {
  assert.equal(isApprovedHistoricalMismatch({
    name: '20261029190000_schedule_revision_logical_shift_id',
    appliedChecksum: 'ceebb575a697bc76b0c2573a51f892b06d1ef55bc86b1297380fbc598a36857b',
    currentChecksum: 'eba7629fe157bba9fe4968f7343d7fb75f8ebc55b38673da9ae7c61789a9a805',
    dependentAppliedChecksum: '201efa032246a6e67aa33122b01ee258a6f3ecfa702440e68d369b860732ad14',
  }), true);
});

test('unknown changed migration or missing dependent migration is rejected', () => {
  const baseline = {
    name: '20261029190000_schedule_revision_logical_shift_id',
    appliedChecksum: 'ceebb575a697bc76b0c2573a51f892b06d1ef55bc86b1297380fbc598a36857b',
    currentChecksum: 'eba7629fe157bba9fe4968f7343d7fb75f8ebc55b38673da9ae7c61789a9a805',
  };
  assert.equal(isApprovedHistoricalMismatch({ ...baseline, dependentAppliedChecksum: null }), false);
  assert.equal(isApprovedHistoricalMismatch({ ...baseline, currentChecksum: 'unexpected', dependentAppliedChecksum: '201efa032246a6e67aa33122b01ee258a6f3ecfa702440e68d369b860732ad14' }), false);
  assert.equal(isApprovedHistoricalMismatch({ ...baseline, name: 'other_migration', dependentAppliedChecksum: '201efa032246a6e67aa33122b01ee258a6f3ecfa702440e68d369b860732ad14' }), false);
});

test('migration checksum uses raw UTF-8 bytes', () => {
  assert.equal(sha256(Buffer.from('test\n')), 'f2ca1bb6c7e907d06dafe4687e579fce76b37e4e93b7605022da52e6ccc26fd2');
});

test('migration preflight allows empty lineage and blocks duplicates without deleting data', () => {
  assert.doesNotThrow(() => assertNoDuplicateGroups(0));
  assert.throws(() => assertNoDuplicateGroups(2), /stop before applying the unique index migration/);
});

test('historical migration waiver is refused without exact old and new checksums', () => {
  const options = {
    name: '20261029190000_schedule_revision_logical_shift_id',
    appliedChecksum: 'ceebb575a697bc76b0c2573a51f892b06d1ef55bc86b1297380fbc598a36857b',
    currentChecksum: 'eba7629fe157bba9fe4968f7343d7fb75f8ebc55b38673da9ae7c61789a9a805',
    dependentAppliedChecksum: '201efa032246a6e67aa33122b01ee258a6f3ecfa702440e68d369b860732ad14',
  };
  assert.equal(isApprovedHistoricalMismatch(options), true);
  for (const key of ['name', 'appliedChecksum', 'currentChecksum', 'dependentAppliedChecksum']) {
    assert.equal(isApprovedHistoricalMismatch({ ...options, [key]: 'tampered' }), false, key);
  }
});

test('F4-11 migration is additive and declares tenant-safe billing uniqueness', () => {
  const sql = readFileSync(new URL('../apps/api/prisma/migrations/20261030170000_f4_11_subscription_foundation/migration.sql', import.meta.url), 'utf8');
  assert.doesNotMatch(sql, /\\b(?:DROP|TRUNCATE|DELETE|UPDATE)\\b/i);
  for (const table of ['WorkspaceSubscription', 'BillingUsageCounter', 'BillingWebhookReceipt']) {
    assert.ok(sql.includes(`CREATE TABLE "${table}"`), table);
  }
  for (const constraint of [
    'WorkspaceSubscription_organizationId_key',
    'WorkspaceSubscription_provider_providerRef_key',
    'BillingUsageCounter_organizationId_metric_periodKey_key',
    'BillingWebhookReceipt_provider_eventId_key',
  ]) assert.ok(sql.includes(constraint), constraint);
  assert.match(sql, /FOREIGN KEY \("organizationId"\) REFERENCES "Organization"\("id"\)/);
});

test('shift lineage historical migration stays unchanged while unique constraint belongs to later migration', () => {
  const early = readFileSync(new URL('../apps/api/prisma/migrations/20261029190000_schedule_revision_logical_shift_id/migration.sql', import.meta.url));
  const later = readFileSync(new URL('../apps/api/prisma/migrations/20261030110001_shift_logical_revision_unique/migration.sql', import.meta.url));
  assert.equal(sha256(early), 'eba7629fe157bba9fe4968f7343d7fb75f8ebc55b38673da9ae7c61789a9a805');
  assert.equal(sha256(later), '201efa032246a6e67aa33122b01ee258a6f3ecfa702440e68d369b860732ad14');
  assert.doesNotMatch(early.toString('utf8'), /CREATE UNIQUE INDEX/);
  assert.match(later.toString('utf8'), /CREATE UNIQUE INDEX/);
});
