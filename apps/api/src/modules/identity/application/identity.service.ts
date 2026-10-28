import { BadRequestException, ConflictException, Injectable, UnauthorizedException } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { PrismaService } from '../../../shared/database/prisma.service';
import { hashPassword, verifyPassword } from '../domain/password';

const SESSION_MS = 7 * 24 * 60 * 60 * 1000;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

@Injectable()
export class IdentityService {
  constructor(private readonly db: PrismaService) {}

  async register(body: unknown) {
    const fields = this.credentials(body);
    if (fields.password.length < 12 || fields.password.length > 128) {
      throw new BadRequestException('PASSWORD_LENGTH_INVALID');
    }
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
    const token = authorization?.match(/^Bearer ([a-f0-9]{64})$/i)?.[1];
    if (!token) throw new UnauthorizedException('AUTH_REQUIRED');
    const session = await this.db.session.findUnique({
      where: { tokenHash: this.digest(token) },
      select: { userId: true, expiresAt: true, revokedAt: true },
    });
    if (!session || session.revokedAt || session.expiresAt <= new Date()) {
      throw new UnauthorizedException('SESSION_INVALID');
    }
    return session.userId;
  }

  async logout(authorization: string | undefined): Promise<{ success: true }> {
    const token = authorization?.match(/^Bearer ([a-f0-9]{64})$/i)?.[1];
    if (!token) throw new UnauthorizedException('AUTH_REQUIRED');
    await this.requireUser(authorization);
    await this.db.session.update({
      where: { tokenHash: this.digest(token) },
      data: { revokedAt: new Date() },
    });
    return { success: true };
  }

  private async createSession(userId: string) {
    const token = randomBytes(32).toString('hex');
    const expiresAt = new Date(Date.now() + SESSION_MS);
    await this.db.session.create({
      data: { userId, tokenHash: this.digest(token), expiresAt },
    });
    return { accessToken: token, tokenType: 'Bearer', expiresAt: expiresAt.toISOString() };
  }

  private credentials(body: unknown): { email: string; password: string } {
    if (typeof body !== 'object' || body === null || Array.isArray(body)) {
      throw new BadRequestException('INVALID_BODY');
    }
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

  private digest(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  private isUniqueConstraint(error: unknown): boolean {
    return typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002';
  }
}
