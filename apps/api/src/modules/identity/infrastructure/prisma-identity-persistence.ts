import { ConflictException, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { IdentityActionPurpose, Prisma } from '@prisma/client';
import { PrismaService } from '../../../shared/database/prisma.service';
import {
  IdentityActionTokenRecord,
  IdentityPersistence,
  IdentityUserRecord,
  RefreshTokenRecord,
} from '../application/identity-persistence.port';

@Injectable()
export class PrismaIdentityPersistence implements IdentityPersistence {
  constructor(private readonly db: PrismaService) {}

  async createUser(email: string, passwordHash: string): Promise<{ id: string } | null> {
    try {
      return await this.db.user.create({ data: { email, passwordHash }, select: { id: true } });
    } catch (error: unknown) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return null;
      throw error;
    }
  }

  findUserByEmail(email: string): Promise<IdentityUserRecord | null> {
    return this.db.user.findUnique({
      where: { email },
      select: { id: true, email: true, passwordHash: true, emailVerifiedAt: true },
    });
  }

  async findUserByFirebaseUid(uid: string): Promise<IdentityUserRecord | null> {
    return this.db.user.findUnique({
      where: { firebaseUid: uid },
      select: { id: true, email: true, passwordHash: true, emailVerifiedAt: true },
    });
  }

  async linkOrCreateFirebaseUser(uid: string, email: string, emailVerifiedAt: Date): Promise<{ id: string }> {
    try {
      return await this.db.$transaction(async (tx) => {
        const byUid = await tx.user.findUnique({ where: { firebaseUid: uid }, select: { id: true } });
        if (byUid) return byUid;

        const byEmail = await tx.user.findUnique({ where: { email }, select: { id: true, firebaseUid: true } });
        if (byEmail) {
          if (byEmail.firebaseUid && byEmail.firebaseUid !== uid) {
            throw new ConflictException('IDENTITY_ALREADY_LINKED');
          }
          const linked = await tx.user.updateMany({
            where: { id: byEmail.id, firebaseUid: null },
            data: { firebaseUid: uid, emailVerifiedAt },
          });
          if (linked.count === 1) return { id: byEmail.id };
          const raced = await tx.user.findUnique({ where: { firebaseUid: uid }, select: { id: true } });
          if (raced) return raced;
          throw new ConflictException('IDENTITY_LINK_CONFLICT');
        }

        const created = await tx.user.create({
          data: { email, firebaseUid: uid, passwordHash: null, emailVerifiedAt },
          select: { id: true },
        });
        return created;
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const raced = await this.db.user.findUnique({ where: { firebaseUid: uid }, select: { id: true } });
        if (raced) return raced;
        throw new ConflictException('IDENTITY_LINK_CONFLICT');
      }
      throw error;
    }
  }

  async createActionToken(
    userId: string,
    purpose: IdentityActionPurpose,
    tokenHash: string,
    expiresAt: Date,
    now: Date,
  ): Promise<void> {
    await this.db.$transaction(async (tx) => {
      await tx.identityActionToken.updateMany({
        where: { userId, purpose, consumedAt: null },
        data: { consumedAt: now },
      });
      await tx.identityActionToken.create({ data: { userId, purpose, tokenHash, expiresAt } });
    });
  }

  findActionToken(tokenHash: string): Promise<IdentityActionTokenRecord | null> {
    return this.db.identityActionToken.findUnique({
      where: { tokenHash },
      select: { id: true, userId: true, purpose: true, expiresAt: true, consumedAt: true },
    });
  }

  async consumeEmailVerification(actionTokenId: string, userId: string, now: Date): Promise<boolean> {
    return this.db.$transaction(async (tx) => {
      const consumed = await tx.identityActionToken.updateMany({
        where: { id: actionTokenId, userId, purpose: 'EMAIL_VERIFICATION', consumedAt: null, expiresAt: { gt: now } },
        data: { consumedAt: now },
      });
      if (consumed.count !== 1) return false;
      await tx.user.update({ where: { id: userId }, data: { emailVerifiedAt: now } });
      await tx.identityActionToken.updateMany({
        where: { userId, purpose: 'EMAIL_VERIFICATION', id: { not: actionTokenId }, consumedAt: null },
        data: { consumedAt: now },
      });
      return true;
    });
  }

  async resetPassword(actionTokenId: string, userId: string, passwordHash: string, now: Date): Promise<boolean> {
    return this.db.$transaction(async (tx) => {
      const consumed = await tx.identityActionToken.updateMany({
        where: { id: actionTokenId, userId, purpose: 'PASSWORD_RESET', consumedAt: null, expiresAt: { gt: now } },
        data: { consumedAt: now },
      });
      if (consumed.count !== 1) return false;
      await tx.user.update({ where: { id: userId }, data: { passwordHash } });
      await tx.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: now } });
      await tx.refreshToken.updateMany({ where: { session: { userId }, revokedAt: null }, data: { revokedAt: now } });
      await tx.identityActionToken.updateMany({
        where: { userId, purpose: 'PASSWORD_RESET', id: { not: actionTokenId }, consumedAt: null },
        data: { consumedAt: now },
      });
      return true;
    });
  }

  async createSessionPair(
    userId: string,
    accessTokenHash: string,
    accessExpiresAt: Date,
    familyId: string,
    refreshTokenHash: string,
    refreshExpiresAt: Date,
  ): Promise<void> {
    await this.db.session.create({
      data: {
        userId,
        tokenHash: accessTokenHash,
        expiresAt: accessExpiresAt,
        refreshTokens: { create: { familyId, tokenHash: refreshTokenHash, expiresAt: refreshExpiresAt } },
      },
    });
  }

  findSessionByAccessTokenHash(tokenHash: string) {
    return this.db.session.findUnique({
      where: { tokenHash },
      select: { id: true, userId: true, expiresAt: true, revokedAt: true },
    });
  }

  async findRefreshTokenByHash(tokenHash: string): Promise<RefreshTokenRecord | null> {
    const record = await this.db.refreshToken.findUnique({
      where: { tokenHash },
      include: { session: { select: { revokedAt: true } } },
    });
    if (!record) return null;
    return {
      id: record.id,
      sessionId: record.sessionId,
      familyId: record.familyId,
      expiresAt: record.expiresAt,
      consumedAt: record.consumedAt,
      revokedAt: record.revokedAt,
      sessionRevokedAt: record.session.revokedAt,
    };
  }

  async rotateRefreshToken(
    tokenId: string,
    sessionId: string,
    familyId: string,
    accessTokenHash: string,
    accessExpiresAt: Date,
    refreshTokenHash: string,
    refreshExpiresAt: Date,
    now: Date,
  ): Promise<boolean> {
    return this.db.$transaction(async (tx) => {
      const consumed = await tx.refreshToken.updateMany({
        where: { id: tokenId, consumedAt: null, revokedAt: null, expiresAt: { gt: now } },
        data: { consumedAt: now },
      });
      if (consumed.count !== 1) {
        await tx.refreshToken.updateMany({ where: { familyId, revokedAt: null }, data: { revokedAt: now } });
        await tx.session.updateMany({ where: { id: sessionId, revokedAt: null }, data: { revokedAt: now } });
        return false;
      }
      await tx.session.update({ where: { id: sessionId }, data: { tokenHash: accessTokenHash, expiresAt: accessExpiresAt } });
      await tx.refreshToken.create({ data: { sessionId, familyId, tokenHash: refreshTokenHash, expiresAt: refreshExpiresAt } });
      return true;
    });
  }

  async revokeRefreshFamily(familyId: string, now: Date): Promise<void> {
    await this.db.$transaction(async (tx) => {
      await tx.refreshToken.updateMany({ where: { familyId, revokedAt: null }, data: { revokedAt: now } });
      await tx.session.updateMany({ where: { refreshTokens: { some: { familyId } }, revokedAt: null }, data: { revokedAt: now } });
    });
  }

  async findSessionIdByRefreshTokenHash(tokenHash: string): Promise<string | null> {
    const token = await this.db.refreshToken.findUnique({ where: { tokenHash }, select: { sessionId: true } });
    return token?.sessionId ?? null;
  }

  async revokeSession(sessionId: string, now: Date): Promise<void> {
    await this.db.$transaction(async (tx) => {
      await tx.session.updateMany({ where: { id: sessionId, revokedAt: null }, data: { revokedAt: now } });
      await tx.refreshToken.updateMany({ where: { sessionId, revokedAt: null }, data: { revokedAt: now } });
    });
  }

  async consumeRateLimitBucket(
    keyHash: string,
    subjectHash: string,
    scope: string,
    now: Date,
    resetBefore: Date,
    purgeBefore: Date,
  ): Promise<number> {
    await this.db.$executeRaw`
      DELETE FROM "AuthRateLimitBucket"
      WHERE "id" IN (
        SELECT "id" FROM "AuthRateLimitBucket"
        WHERE "updatedAt" < ${purgeBefore}
        ORDER BY "updatedAt"
        LIMIT 100
      )
    `;
    const [bucket] = await this.db.$queryRaw<Array<{ attempts: number }>>`
      INSERT INTO "AuthRateLimitBucket" ("id", "keyHash", "subjectHash", "scope", "windowStartedAt", "attempts", "updatedAt")
      VALUES (${randomUUID()}, ${keyHash}, ${subjectHash}, ${scope}, ${now}, 1, ${now})
      ON CONFLICT ("keyHash") DO UPDATE SET
        "attempts" = CASE
          WHEN "AuthRateLimitBucket"."windowStartedAt" <= ${resetBefore} THEN 1
          ELSE "AuthRateLimitBucket"."attempts" + 1
        END,
        "windowStartedAt" = CASE
          WHEN "AuthRateLimitBucket"."windowStartedAt" <= ${resetBefore} THEN ${now}
          ELSE "AuthRateLimitBucket"."windowStartedAt"
        END,
        "updatedAt" = ${now}
      RETURNING "attempts"
    `;
    return bucket.attempts;
  }
}
