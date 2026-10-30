import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { hashPassword, verifyPassword } from '../domain/password';
import { AUTH_RATE_LIMITS, hashRateLimitKey, hashRateLimitSubject } from '../domain/auth-rate-limit';
import { createOpaqueToken, hashToken, isUnexpired } from '../domain/auth-token';
import { IDENTITY_EMAIL_SENDER, IdentityEmailSender } from './identity-email-sender.port';
import { IdentitySessionVerifier } from './identity-session.port';
import {
  IDENTITY_PERSISTENCE,
  FIREBASE_IDENTITY_TOKEN_VERIFIER,
  FirebaseIdentityTokenVerifier,
  IdentityActionPurpose,
  IdentityPersistence,
} from './identity-persistence.port';

const ACCESS_TOKEN_MS = 15 * 60 * 1000;
const REFRESH_TOKEN_MS = 30 * 24 * 60 * 60 * 1000;
const VERIFICATION_TOKEN_MS = 24 * 60 * 60 * 1000;
const PASSWORD_RESET_TOKEN_MS = 60 * 60 * 1000;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DUMMY_PASSWORD_HASH =
  'scrypt$00000000000000000000000000000000$2a3ef513fc1c8f560cfd8fabcea90f1f30a556acbd23e93fb0de5ffab0fb6a2d472b1a3ea45cf45815ac2bca4b8a33967380b65446a821d5aa8da908bad98f10';

@Injectable()
export class IdentityService implements IdentitySessionVerifier {
  constructor(
    @Inject(IDENTITY_PERSISTENCE) private readonly store: IdentityPersistence,
    @Inject(IDENTITY_EMAIL_SENDER) private readonly emailSender: IdentityEmailSender,
    @Inject(FIREBASE_IDENTITY_TOKEN_VERIFIER) private readonly firebaseTokens: FirebaseIdentityTokenVerifier,
  ) {}

  async register(body: unknown, ip = 'unknown') {
    const fields = this.credentials(body);
    this.validateNewPassword(fields.password);
    await this.limit('register', fields.email, ip);

    const user = await this.store.createUser(fields.email, await hashPassword(fields.password));
    if (user) await this.sendAction(user.id, fields.email, 'EMAIL_VERIFICATION');
    // Keep both response and status identical for new and existing addresses.
    return { message: 'If the address can be registered, a verification email will be sent.' };
  }

  async login(body: unknown, ip = 'unknown') {
    const fields = this.credentials(body);
    await this.limit('login', fields.email, ip);
    const user = await this.store.findUserByEmail(fields.email);
    const passwordMatches = await verifyPassword(fields.password, user?.passwordHash ?? DUMMY_PASSWORD_HASH);
    if (!user || !passwordMatches || !user.emailVerifiedAt) {
      throw new UnauthorizedException('INVALID_CREDENTIALS');
    }
    return this.createSessionPair(user.id);
  }

  async firebaseSession(body: unknown, ip = 'unknown') {
    const data = this.object(body);
    const idToken = data.idToken;
    if (typeof idToken !== 'string' || idToken.length < 100 || idToken.length > 8192) {
      throw new BadRequestException('FIREBASE_TOKEN_INVALID');
    }
    await this.limit('firebaseSession', hashToken(idToken), ip);
    const identity = await this.firebaseTokens.verify(idToken);
    if (!identity.emailVerified || typeof identity.email !== 'string') {
      throw new UnauthorizedException('EMAIL_VERIFICATION_REQUIRED');
    }
    const email = this.normalizedEmail(identity.email);
    if (!identity.uid || identity.uid.length > 128) throw new UnauthorizedException('FIREBASE_IDENTITY_INVALID');

    const user = await this.store.linkOrCreateFirebaseUser(identity.uid, email, new Date());
    return this.createSessionPair(user.id);
  }

  async verifyEmail(body: unknown, ip = 'unknown') {
    const token = this.actionToken(body);
    await this.limit('verifyEmail', hashToken(token), ip);
    const action = await this.store.findActionToken(hashToken(token));
    const now = new Date();
    if (!action || action.purpose !== 'EMAIL_VERIFICATION' || action.consumedAt || !isUnexpired(action.expiresAt, now)) {
      throw new UnauthorizedException('ACTION_TOKEN_INVALID');
    }
    if (!(await this.store.consumeEmailVerification(action.id, action.userId, now))) {
      throw new UnauthorizedException('ACTION_TOKEN_INVALID');
    }
    return { success: true };
  }

  async resendVerification(body: unknown, ip = 'unknown') {
    const email = this.email(body);
    await this.limit('resendVerification', email, ip);
    const user = await this.store.findUserByEmail(email);
    if (user && !user.emailVerifiedAt) await this.sendAction(user.id, email, 'EMAIL_VERIFICATION');
    return { message: 'If the account needs verification, an email will be sent.' };
  }

  async requestPasswordReset(body: unknown, ip = 'unknown') {
    const email = this.email(body);
    await this.limit('passwordForgot', email, ip);
    const user = await this.store.findUserByEmail(email);
    if (user) await this.sendAction(user.id, email, 'PASSWORD_RESET');
    return { message: 'If an account exists, a password reset email will be sent.' };
  }

  async resetPassword(body: unknown, ip = 'unknown') {
    const data = this.object(body);
    const token = this.actionToken(data);
    if (typeof data.password !== 'string') throw new BadRequestException('INVALID_CREDENTIALS_FORMAT');
    this.validateNewPassword(data.password);
    await this.limit('passwordReset', hashToken(token), ip);
    const action = await this.store.findActionToken(hashToken(token));
    const now = new Date();
    if (!action || action.purpose !== 'PASSWORD_RESET' || action.consumedAt || !isUnexpired(action.expiresAt, now)) {
      throw new UnauthorizedException('ACTION_TOKEN_INVALID');
    }
    const changed = await this.store.resetPassword(action.id, action.userId, await hashPassword(data.password), now);
    if (!changed) throw new UnauthorizedException('ACTION_TOKEN_INVALID');
    return { success: true };
  }

  async refresh(body: unknown, ip = 'unknown') {
    const data = this.object(body);
    const token = this.bearerToken(data.refreshToken);
    await this.limit('refresh', hashToken(token), ip);
    const now = new Date();
    const current = await this.store.findRefreshTokenByHash(hashToken(token));
    if (!current) throw new UnauthorizedException('REFRESH_TOKEN_INVALID');
    if (current.consumedAt || current.revokedAt) {
      await this.store.revokeRefreshFamily(current.familyId, now);
      throw new UnauthorizedException('REFRESH_TOKEN_REUSED');
    }
    if (!isUnexpired(current.expiresAt, now) || current.sessionRevokedAt) {
      throw new UnauthorizedException('REFRESH_TOKEN_INVALID');
    }

    const accessToken = createOpaqueToken();
    const refreshToken = createOpaqueToken();
    const accessExpiresAt = new Date(now.getTime() + ACCESS_TOKEN_MS);
    const refreshExpiresAt = current.expiresAt;
    const rotated = await this.store.rotateRefreshToken(
      current.id,
      current.sessionId,
      current.familyId,
      hashToken(accessToken),
      accessExpiresAt,
      hashToken(refreshToken),
      refreshExpiresAt,
      now,
    );
    if (!rotated) throw new UnauthorizedException('REFRESH_TOKEN_REUSED');
    return this.tokenResponse(accessToken, refreshToken, accessExpiresAt, refreshExpiresAt);
  }

  async requireUser(authorization: string | undefined): Promise<string> {
    const token = authorization?.match(/^Bearer ([a-f0-9]{64})$/i)?.[1];
    if (!token) throw new UnauthorizedException('AUTH_REQUIRED');
    const session = await this.store.findSessionByAccessTokenHash(hashToken(token));
    if (!session || session.revokedAt || !isUnexpired(session.expiresAt)) {
      throw new UnauthorizedException('SESSION_INVALID');
    }
    return session.userId;
  }

  async logout(authorization: string | undefined, body?: unknown): Promise<{ success: true }> {
    const accessToken = authorization?.match(/^Bearer ([a-f0-9]{64})$/i)?.[1];
    let sessionId: string | null = null;
    if (accessToken) {
      await this.requireUser(authorization);
      const session = await this.store.findSessionByAccessTokenHash(hashToken(accessToken));
      sessionId = session?.id ?? null;
    } else if (body && typeof body === 'object' && !Array.isArray(body)) {
      const refreshToken = (body as Record<string, unknown>).refreshToken;
      if (typeof refreshToken === 'string' && /^[a-f0-9]{64}$/i.test(refreshToken)) {
        sessionId = await this.store.findSessionIdByRefreshTokenHash(hashToken(refreshToken));
      }
    }
    if (!sessionId) throw new UnauthorizedException('AUTH_REQUIRED');
    await this.store.revokeSession(sessionId, new Date());
    return { success: true };
  }

  private async createSessionPair(userId: string) {
    const accessToken = createOpaqueToken();
    const refreshToken = createOpaqueToken();
    const now = new Date();
    const accessExpiresAt = new Date(now.getTime() + ACCESS_TOKEN_MS);
    const refreshExpiresAt = new Date(now.getTime() + REFRESH_TOKEN_MS);
    await this.store.createSessionPair(
      userId,
      hashToken(accessToken),
      accessExpiresAt,
      randomUUID(),
      hashToken(refreshToken),
      refreshExpiresAt,
    );
    return this.tokenResponse(accessToken, refreshToken, accessExpiresAt, refreshExpiresAt);
  }

  private tokenResponse(accessToken: string, refreshToken: string, accessExpiresAt: Date, refreshExpiresAt: Date) {
    return {
      accessToken,
      refreshToken,
      tokenType: 'Bearer',
      expiresAt: accessExpiresAt.toISOString(),
      refreshExpiresAt: refreshExpiresAt.toISOString(),
    };
  }

  private async sendAction(userId: string, email: string, purpose: IdentityActionPurpose): Promise<void> {
    const token = createOpaqueToken();
    const now = new Date();
    const ttl = purpose === 'EMAIL_VERIFICATION' ? VERIFICATION_TOKEN_MS : PASSWORD_RESET_TOKEN_MS;
    await this.store.createActionToken(userId, purpose, hashToken(token), new Date(now.getTime() + ttl), now);
    if (purpose === 'EMAIL_VERIFICATION') await this.emailSender.sendVerificationEmail(email, token);
    else await this.emailSender.sendPasswordResetEmail(email, token);
  }

  private async limit(
    operation: keyof typeof AUTH_RATE_LIMITS,
    subject: string,
    ip: string,
  ): Promise<void> {
    const policy = AUTH_RATE_LIMITS[operation];
    const now = new Date();
    const resetBefore = new Date(now.getTime() - policy.windowMs);
    const purgeBefore = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    const ipSubject = `ip:${ip || 'unknown'}`;
    const ipCount = await this.store.consumeRateLimitBucket(
      hashRateLimitKey(`${operation}:ip`, ipSubject, ''),
      hashRateLimitSubject(ipSubject),
      `${operation}:ip`,
      now,
      resetBefore,
      purgeBefore,
    );
    if (ipCount > policy.ipAttempts) {
      throw new HttpException('RATE_LIMITED', HttpStatus.TOO_MANY_REQUESTS);
    }
    const subjectCount = await this.store.consumeRateLimitBucket(
      hashRateLimitKey(operation, subject, ''),
      hashRateLimitSubject(subject),
      operation,
      now,
      resetBefore,
      purgeBefore,
    );
    if (subjectCount > policy.attempts) {
      throw new HttpException('RATE_LIMITED', HttpStatus.TOO_MANY_REQUESTS);
    }
  }

  private credentials(body: unknown): { email: string; password: string } {
    const data = this.object(body);
    if (typeof data.password !== 'string' || data.password.length === 0 || data.password.length > 128) {
      throw new BadRequestException('INVALID_CREDENTIALS_FORMAT');
    }
    return { email: this.normalizedEmail(data.email), password: data.password };
  }

  private email(body: unknown): string {
    const data = this.object(body);
    return this.normalizedEmail(data.email);
  }

  private normalizedEmail(value: unknown): string {
    if (typeof value !== 'string') throw new BadRequestException('INVALID_CREDENTIALS_FORMAT');
    const email = value.trim().toLowerCase();
    if (email.length > 254 || !EMAIL_PATTERN.test(email)) throw new BadRequestException('INVALID_CREDENTIALS_FORMAT');
    return email;
  }

  private validateNewPassword(password: string): void {
    if (password.length < 12 || password.length > 128) throw new BadRequestException('PASSWORD_LENGTH_INVALID');
  }

  private actionToken(body: unknown): string {
    const data = this.object(body);
    return this.bearerToken(data.token);
  }

  private bearerToken(value: unknown): string {
    if (typeof value !== 'string' || !/^[a-f0-9]{64}$/i.test(value)) {
      throw new BadRequestException('INVALID_TOKEN_FORMAT');
    }
    return value.toLowerCase();
  }

  private object(body: unknown): Record<string, unknown> {
    if (typeof body !== 'object' || body === null || Array.isArray(body)) {
      throw new BadRequestException('INVALID_BODY');
    }
    return body as Record<string, unknown>;
  }
}
