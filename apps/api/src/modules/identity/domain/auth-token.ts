import { createHash, randomBytes } from 'node:crypto';

export function createOpaqueToken(): string {
  return randomBytes(32).toString('hex');
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function isUnexpired(expiresAt: Date, now = new Date()): boolean {
  return expiresAt.getTime() > now.getTime();
}
