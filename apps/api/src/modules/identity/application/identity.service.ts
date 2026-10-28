import { BadRequestException, ConflictException, Injectable, UnauthorizedException } from '@nestjs/common';
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { PrismaService } from '../../../shared/database/prisma.service';
import { hashPassword, verifyPassword } from '../domain/password';

const ACCESS_MS = 15 * 60 * 1000;
const REFRESH_MS = 7 * 24 * 60 * 60 * 1000;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

@Injectable()
export class IdentityService {
  constructor(private readonly db: PrismaService) {}

  async register(body: unknown) {
    const fields = this.credentials(body);
    if (fields.password.length < 12) throw new BadRequestException('PASSWORD_LENGTH_INVALID');
    const passwordHash = await hashPassword(fields.password);
    try {
      const user = await this.db.user.create({ data: { email: fields.email, passwordHash } });
      return this.createSession(user.id);
    } catch (error: unknown) {
      if (this.isUniqueConstraint(error)) throw new ConflictException('REGISTRATION_UNAVAILABLE');
      throw error;
    }
  }

  async login(body: unknown) {
    const fields = this.credentials(body);
    const user = await this.db.user.findUnique({ where: { email: fields.email } });
    if (!user || !(await verifyPassword(fields.password, user.passwordHash))) {
      throw new UnauthorizedException('INVALID_CREDENTIALS');
    }
    return this.createSession(user.id);
  }

  async requireUser(authorization: string | undefined): Promise<string> {
    const token = this.accessToken(authorization);
    const session = await this.db.session.findUnique({
      where: { tokenHash: this.digest(token) },
      select: { userId: true, expiresAt: true, revokedAt: true },
    });
    if (!session || session.revokedAt || session.expiresAt <= new Date()) {
      throw new UnauthorizedException('SESSION_INVALID');
    }
    return session.userId;
  }

  async refresh(body: unknown) {
    if (typeof body !== 'object' || !body || Array.isArray(body)) throw new UnauthorizedException('REFRESH_INVALID');
    const value = (body as Record<string, unknown>).refreshToken;
    if (typeof value !== 'string' || !/^[0-9a-f-]{36}\.[a-f0-9]{64}$/.test(value)) {
      throw new UnauthorizedException('REFRESH_INVALID');
    }
    const sessionId = value.slice(0, 36);
    const current = await this.db.session.findUnique({
      where: { id: sessionId },
      select: { refreshTokenHash: true, refreshExpiresAt: true, revokedAt: true },
    });
    if (!current || current.revokedAt || !current.refreshTokenHash) throw new UnauthorizedException('REFRESH_INVALID');
    const suppliedHash = this.digest(value);
    if (!this.hashesEqual(current.refreshTokenHash, suppliedHash)) {
      await this.db.session.updateMany({ where: { id: sessionId }, data: { revokedAt: new Date() } });
      throw new UnauthorizedException('REFRESH_REUSE_DETECTED');
    }
    if (!current.refreshExpiresAt || current.refreshExpiresAt <= new Date()) {
      throw new UnauthorizedException('REFRESH_EXPIRED');
    }
    const token = randomBytes(32).toString('hex');
    const refreshToken = sessionId + '.' + randomBytes(32).toString('hex');
    const accessExpires = new Date(Date.now() + ACCESS_MS);
    const updated = await this.db.session.updateMany({
      where: { id: sessionId, refreshTokenHash: suppliedHash, revokedAt: null, refreshExpiresAt: { gt: new Date() } },
      data: { tokenHash: this.digest(token), refreshTokenHash: this.digest(refreshToken), expiresAt: accessExpires },
    });
    if (updated.count !== 1) throw new UnauthorizedException('REFRESH_CONFLICT');
    return { accessToken: token, refreshToken, tokenType: 'Bearer', expiresAt: accessExpires.toISOString() };
  }

  async logout(authorization: string | undefined): Promise<{ success: true }> {
    const token = this.accessToken(authorization);
    await this.requireUser(authorization);
    await this.db.session.update({
      where: { tokenHash: this.digest(token) },
      data: { revokedAt: new Date() },
    });
    return { success: true };
  }

  private async createSession(userId: string) {
    const token = randomBytes(32).toString('hex');
    const sessionId = randomUUID();
    const refreshToken = sessionId + '.' + randomBytes(32).toString('hex');
    const expiresAt = new Date(Date.now() + ACCESS_MS);
    const refreshExpiresAt = new Date(Date.now() + REFRESH_MS);
    await this.db.session.create({
      data: { id: sessionId, userId, tokenHash: this.digest(token), refreshTokenHash: this.digest(refreshToken), expiresAt, refreshExpiresAt },
    });
    return { accessToken: token, refreshToken, tokenType: 'Bearer', expiresAt: expiresAt.toISOString() };
  }

  private accessToken(authorization: string | undefined) {
    const token = authorization?.match(/^Bearer ([a-f0-9]{64})$/i)?.[1];
    if (!token) throw new UnauthorizedException('AUTH_REQUIRED');
    return token;
  }

  private credentials(body: unknown): { email: string; password: string } {
    if (typeof body !== 'object' || body === null || Array.isArray(body)) throw new BadRequestException('INVALID_BODY');
    const data = body as Record<string, unknown>;
    if (typeof data.email !== 'string' || typeof data.password !== 'string') {
      throw new BadRequestException('INVALID_CREDENTIALS_FORMAT');
    }
    const email = data.email.trim().toLowerCase();
    if (email.length > 254 || !EMAIL_PATTERN.test(email) || data.password.length > 128 || data.password.length === 0) {
      throw new BadRequestException('INVALID_CREDENTIALS_FORMAT');
    }
    return { email, password: data.password };
  }

  private digest(token: string) { return createHash('sha256').update(token).digest('hex'); }

  private hashesEqual(a: string, b: string) {
    return /^[a-f0-9]{64}$/.test(a) && timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
  }

  private isUniqueConstraint(error: unknown): boolean {
    return typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002';
  }
}
