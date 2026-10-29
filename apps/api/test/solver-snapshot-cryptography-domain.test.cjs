const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { decryptSnapshot, encryptSnapshot, parseSnapshotEncryptionKey, snapshotRetentionExpiry } = require('../dist/modules/optimization/infrastructure/solver-snapshot-cryptography');

const context = { tenantId: 'tenant-synthetic', jobId: 'job-synthetic', scheduleId: 'schedule-synthetic', revisionId: 'revision-synthetic', snapshotHash: `sha256:${'a'.repeat(64)}` };

test('AES-256-GCM round trip is bound to tenant, job, revision and hash metadata', () => {
  const key = randomBytes(32);
  const encrypted = encryptSnapshot('{"synthetic":true}', key, 'key-1', context);
  assert.equal(decryptSnapshot(encrypted, key, context), '{"synthetic":true}');
  assert.throws(() => decryptSnapshot(encrypted, key, { ...context, tenantId: 'foreign-tenant' }), /SNAPSHOT_AUTHENTICATION_FAILED/);
});

test('ciphertext tampering and a wrong key fail closed', () => {
  const key = randomBytes(32);
  const encrypted = encryptSnapshot('{"synthetic":true}', key, 'key-1', context);
  assert.throws(() => decryptSnapshot({ ...encrypted, ciphertext: `${encrypted.ciphertext.slice(0, -2)}AA` }, key, context), /SNAPSHOT_AUTHENTICATION_FAILED/);
  assert.throws(() => decryptSnapshot(encrypted, randomBytes(32), context), /SNAPSHOT_AUTHENTICATION_FAILED/);
});

test('encryption key parser accepts only base64-encoded 32 byte keys', () => {
  const encoded = randomBytes(32).toString('base64');
  assert.equal(parseSnapshotEncryptionKey(encoded).length, 32);
  assert.throws(() => parseSnapshotEncryptionKey('not-a-key'), /SOLVER_SNAPSHOT_ENCRYPTION_KEY_INVALID/);
  assert.throws(() => parseSnapshotEncryptionKey(randomBytes(24).toString('base64')), /SOLVER_SNAPSHOT_ENCRYPTION_KEY_INVALID/);
});

test('snapshot expiry uses a validated configurable default and rejects out-of-range retention', () => {
  const now = new Date('2026-10-29T00:00:00.000Z');
  assert.equal(snapshotRetentionExpiry(now, undefined).toISOString(), '2026-11-28T00:00:00.000Z');
  assert.equal(snapshotRetentionExpiry(now, '7').toISOString(), '2026-11-05T00:00:00.000Z');
  assert.throws(() => snapshotRetentionExpiry(now, '0'), /SOLVER_SNAPSHOT_RETENTION_DAYS_INVALID/);
});
