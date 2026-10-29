export const IDENTITY_SESSION_VERIFIER = 'IDENTITY_SESSION_VERIFIER';

/** Published identity contract for protected application entry points. */
export interface IdentitySessionVerifier {
  requireUser(authorization: string | undefined): Promise<string>;
}
