import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

export interface SolverSnapshotEncryptionContext {
  readonly tenantId: string;
  readonly jobId: string;
  readonly scheduleId: string;
  readonly revisionId: string;
  readonly snapshotHash: string;
}

export interface EncryptedSolverSnapshot {
  readonly encryptionKeyId: string;
  readonly nonce: string;
  readonly authenticationTag: string;
  readonly ciphertext: string;
}

export function parseSnapshotEncryptionKey(value: string | undefined): Buffer {
  if (typeof value !== 'string' || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/u.test(value)) {
    throw new Error('SOLVER_SNAPSHOT_ENCRYPTION_KEY_INVALID');
  }
  const key = Buffer.from(value, 'base64');
  if (key.length !== 32 || key.toString('base64') !== value) throw new Error('SOLVER_SNAPSHOT_ENCRYPTION_KEY_INVALID');
  return key;
}

export function encryptSnapshot(
  plaintext: string,
  key: Uint8Array,
  encryptionKeyId: string,
  context: SolverSnapshotEncryptionContext,
): EncryptedSolverSnapshot {
  assertKey(key);
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  cipher.setAAD(additionalData(context));
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return Object.freeze({
    encryptionKeyId,
    nonce: nonce.toString('base64'),
    authenticationTag: cipher.getAuthTag().toString('base64'),
    ciphertext: ciphertext.toString('base64'),
  });
}

export function decryptSnapshot(
  encrypted: EncryptedSolverSnapshot,
  key: Uint8Array,
  context: SolverSnapshotEncryptionContext,
): string {
  try {
    assertKey(key);
    const nonce = strictBase64(encrypted.nonce, 12);
    const authenticationTag = strictBase64(encrypted.authenticationTag, 16);
    const ciphertext = strictBase64(encrypted.ciphertext);
    const decipher = createDecipheriv('aes-256-gcm', key, nonce);
    decipher.setAAD(additionalData(context));
    decipher.setAuthTag(authenticationTag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  } catch {
    throw new Error('SNAPSHOT_AUTHENTICATION_FAILED');
  }
}

export function snapshotRetentionExpiry(now: Date, configuredDays: string | undefined): Date {
  const days = configuredDays === undefined ? 30 : Number(configuredDays);
  if (!Number.isSafeInteger(days) || days < 1 || days > 365 || (configuredDays !== undefined && !/^\d{1,3}$/u.test(configuredDays))) {
    throw new Error('SOLVER_SNAPSHOT_RETENTION_DAYS_INVALID');
  }
  const expiresAt = new Date(now.getTime());
  expiresAt.setUTCDate(expiresAt.getUTCDate() + days);
  return expiresAt;
}

function assertKey(key: Uint8Array): void {
  if (key.length !== 32) throw new Error('SOLVER_SNAPSHOT_ENCRYPTION_KEY_INVALID');
}

function strictBase64(value: string, expectedBytes?: number): Buffer {
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/u.test(value)) throw new Error('SNAPSHOT_CIPHERTEXT_INVALID');
  const decoded = Buffer.from(value, 'base64');
  if (decoded.toString('base64') !== value || (expectedBytes !== undefined && decoded.length !== expectedBytes)) throw new Error('SNAPSHOT_CIPHERTEXT_INVALID');
  return decoded;
}

function additionalData(context: SolverSnapshotEncryptionContext): Buffer {
  return Buffer.from(JSON.stringify({
    tenantId: context.tenantId,
    jobId: context.jobId,
    scheduleId: context.scheduleId,
    revisionId: context.revisionId,
    snapshotHash: context.snapshotHash,
  }), 'utf8');
}
