export type IdentityActionPurpose = 'EMAIL_VERIFICATION' | 'PASSWORD_RESET';

export interface IdentityUserRecord {
  id: string;
  email: string;
  passwordHash: string | null;
  emailVerifiedAt: Date | null;
}

export interface IdentityActionTokenRecord {
  id: string;
  userId: string;
  purpose: IdentityActionPurpose;
  expiresAt: Date;
  consumedAt: Date | null;
}

export interface RefreshTokenRecord {
  id: string;
  sessionId: string;
  familyId: string;
  expiresAt: Date;
  consumedAt: Date | null;
  revokedAt: Date | null;
  sessionRevokedAt: Date | null;
}

export interface IdentityPersistence {
  createUser(email: string, passwordHash: string): Promise<{ id: string } | null>;
  findUserByEmail(email: string): Promise<IdentityUserRecord | null>;
  linkOrCreateFirebaseUser(uid: string, email: string, emailVerifiedAt: Date): Promise<{ id: string }>;
  findUserByFirebaseUid(uid: string): Promise<IdentityUserRecord | null>;
  createActionToken(userId: string, purpose: IdentityActionPurpose, tokenHash: string, expiresAt: Date, now: Date): Promise<void>;
  findActionToken(tokenHash: string): Promise<IdentityActionTokenRecord | null>;
  consumeEmailVerification(actionTokenId: string, userId: string, now: Date): Promise<boolean>;
  resetPassword(actionTokenId: string, userId: string, passwordHash: string, now: Date): Promise<boolean>;
  createSessionPair(
    userId: string,
    accessTokenHash: string,
    accessExpiresAt: Date,
    familyId: string,
    refreshTokenHash: string,
    refreshExpiresAt: Date,
  ): Promise<void>;
  findSessionByAccessTokenHash(tokenHash: string): Promise<{ id: string; userId: string; expiresAt: Date; revokedAt: Date | null } | null>;
  findRefreshTokenByHash(tokenHash: string): Promise<RefreshTokenRecord | null>;
  rotateRefreshToken(
    tokenId: string,
    sessionId: string,
    familyId: string,
    accessTokenHash: string,
    accessExpiresAt: Date,
    refreshTokenHash: string,
    refreshExpiresAt: Date,
    now: Date,
  ): Promise<boolean>;
  revokeRefreshFamily(familyId: string, now: Date): Promise<void>;
  findSessionIdByRefreshTokenHash(tokenHash: string): Promise<string | null>;
  revokeSession(sessionId: string, now: Date): Promise<void>;
  consumeRateLimitBucket(
    keyHash: string,
    subjectHash: string,
    scope: string,
    now: Date,
    resetBefore: Date,
    purgeBefore: Date,
  ): Promise<number>;
}

export const IDENTITY_PERSISTENCE = 'IDENTITY_PERSISTENCE';

export interface FirebaseIdentityToken {
  uid: string;
  email: string | null;
  emailVerified: boolean;
}

export interface FirebaseIdentityTokenVerifier {
  verify(idToken: string): Promise<FirebaseIdentityToken>;
}

export const FIREBASE_IDENTITY_TOKEN_VERIFIER = 'FIREBASE_IDENTITY_TOKEN_VERIFIER';
