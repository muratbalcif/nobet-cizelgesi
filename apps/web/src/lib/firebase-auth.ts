'use client';

import { getApp, getApps, initializeApp, type FirebaseOptions } from 'firebase/app';
import {
  createUserWithEmailAndPassword,
  getAuth,
  inMemoryPersistence,
  sendEmailVerification,
  setPersistence,
  signInWithEmailAndPassword,
  signOut,
  type Auth,
} from 'firebase/auth';

function firebaseOptions(): FirebaseOptions {
  const options = {
    apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
    authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
    projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
    storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
    messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
    appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
    measurementId: process.env.NEXT_PUBLIC_FIREBASE_MEASUREMENT_ID,
  };
  if (!options.apiKey || !options.authDomain || !options.projectId || !options.appId) {
    throw new Error('FIREBASE_WEB_NOT_CONFIGURED');
  }
  return options as FirebaseOptions;
}

let authPromise: Promise<Auth> | undefined;

export function isFirebaseAuthEnabled(): boolean {
  return process.env.NEXT_PUBLIC_FIREBASE_AUTH_ENABLED !== 'false' && Boolean(
    process.env.NEXT_PUBLIC_FIREBASE_API_KEY &&
    process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN &&
    process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID &&
    process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
  );
}

export function firebaseAuth(): Promise<Auth> {
  authPromise ??= (async () => {
    const options = firebaseOptions();
    const app = getApps().some((candidate) => candidate.name === 'nobet-web')
      ? getApp('nobet-web')
      : initializeApp(options, 'nobet-web');
    const auth = getAuth(app);
    await setPersistence(auth, inMemoryPersistence);
    return auth;
  })();
  return authPromise;
}

export async function registerFirebaseAccount(email: string, password: string): Promise<boolean> {
  const auth = await firebaseAuth();
  const { user } = await createUserWithEmailAndPassword(auth, email, password);
  let verificationSent = false;
  try {
    await sendEmailVerification(user, { url: `${window.location.origin}/login?verified=1` });
    verificationSent = true;
  } catch {
    // The Firebase account exists. Let the user stay on the verification step and retry there.
  } finally {
    await signOut(auth);
  }
  return verificationSent;
}

export async function resendFirebaseVerification(email: string, password: string): Promise<void> {
  const auth = await firebaseAuth();
  const { user } = await signInWithEmailAndPassword(auth, email, password);
  try {
    if (!user.emailVerified) await sendEmailVerification(user, { url: `${window.location.origin}/login?verified=1` });
  } finally {
    await signOut(auth);
  }
}

export async function loginFirebaseAccount(email: string, password: string): Promise<string> {
  const auth = await firebaseAuth();
  const { user } = await signInWithEmailAndPassword(auth, email, password);
  if (!user.emailVerified) {
    try {
      await sendEmailVerification(user, { url: `${window.location.origin}/login?verified=1` });
    } catch {
      // Do not create an application session; the page still offers a resend path.
    } finally {
      await signOut(auth);
    }
    throw new Error('EMAIL_VERIFICATION_REQUIRED');
  }
  try {
    return await user.getIdToken(true);
  } finally {
    await signOut(auth);
  }
}

export async function exchangeFirebaseToken(idToken: string): Promise<Response> {
  return fetch('/api/auth/firebase/session', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ idToken }),
  });
}

export function firebaseErrorCode(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    return String((error as { code: unknown }).code);
  }
  return error instanceof Error ? error.message : 'FIREBASE_AUTH_FAILED';
}
