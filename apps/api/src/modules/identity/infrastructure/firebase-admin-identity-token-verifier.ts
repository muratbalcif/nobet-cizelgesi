import { Injectable, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { applicationDefault, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { FirebaseIdentityToken, FirebaseIdentityTokenVerifier } from '../application/identity-persistence.port';

@Injectable()
export class FirebaseAdminIdentityTokenVerifier implements FirebaseIdentityTokenVerifier {
  async verify(idToken: string): Promise<FirebaseIdentityToken> {
    const projectId = process.env.FIREBASE_PROJECT_ID;
    if (!projectId) throw new ServiceUnavailableException('FIREBASE_AUTH_NOT_CONFIGURED');

    try {
      const appName = `nobet-firebase-${projectId}`;
      const app = getApps().find((candidate) => candidate.name === appName) ?? initializeApp({
        credential: applicationDefault(),
        projectId,
      }, appName);
      const decoded = await getAuth(app).verifyIdToken(idToken, true);
      if (decoded.aud !== projectId || decoded.iss !== `https://securetoken.google.com/${projectId}`) {
        throw new UnauthorizedException('FIREBASE_TOKEN_INVALID');
      }
      return {
        uid: decoded.uid,
        email: typeof decoded.email === 'string' ? decoded.email : null,
        emailVerified: decoded.email_verified === true,
      };
    } catch (error) {
      if (error instanceof UnauthorizedException) throw error;
      const code = typeof error === 'object' && error !== null && 'code' in error
        ? String((error as { code: unknown }).code)
        : '';
      if (/auth\/(invalid|expired|revoked|argument-error|user-disabled)/u.test(code)) {
        throw new UnauthorizedException('FIREBASE_TOKEN_INVALID');
      }
      throw new ServiceUnavailableException('FIREBASE_AUTH_UNAVAILABLE');
    }
  }
}
