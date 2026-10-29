export const IDENTITY_EMAIL_SENDER = 'IDENTITY_EMAIL_SENDER';

export interface IdentityEmailSender {
  sendVerificationEmail(email: string, token: string): Promise<void>;
  sendPasswordResetEmail(email: string, token: string): Promise<void>;
}
