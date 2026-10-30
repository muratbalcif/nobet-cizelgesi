import { createHmac } from 'node:crypto';

export const AUTH_RATE_LIMITS = {
  register: { attempts: 5, ipAttempts: 30, windowMs: 60 * 60 * 1000 },
  login: { attempts: 10, ipAttempts: 100, windowMs: 15 * 60 * 1000 },
  firebaseSession: { attempts: 10, ipAttempts: 100, windowMs: 15 * 60 * 1000 },
  verifyEmail: { attempts: 5, ipAttempts: 30, windowMs: 60 * 60 * 1000 },
  resendVerification: { attempts: 5, ipAttempts: 30, windowMs: 60 * 60 * 1000 },
  passwordForgot: { attempts: 5, ipAttempts: 30, windowMs: 60 * 60 * 1000 },
  passwordReset: { attempts: 5, ipAttempts: 30, windowMs: 60 * 60 * 1000 },
  refresh: { attempts: 30, ipAttempts: 120, windowMs: 15 * 60 * 1000 },
} as const;

function secret(): string {
  const configured = process.env.AUTH_RATE_LIMIT_SECRET;
  if (configured && configured.length >= 32) return configured;
  if (configured) throw new Error('AUTH_RATE_LIMIT_SECRET must contain at least 32 characters');
  if (process.env.NODE_ENV === 'production') {
    throw new Error('AUTH_RATE_LIMIT_SECRET is required in production');
  }
  return 'development-only-auth-rate-limit-key';
}

export function assertAuthRateLimitSecret(): void {
  secret();
}

export function hashRateLimitSubject(subject: string): string {
  return createHmac('sha256', secret()).update(subject.trim().toLowerCase()).digest('hex');
}

export function hashRateLimitKey(scope: string, subject: string, clientIp: string): string {
  return createHmac('sha256', secret())
    .update(`${scope}\n${subject.trim().toLowerCase()}\n${clientIp}`)
    .digest('hex');
}
