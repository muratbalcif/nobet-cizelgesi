'use client';

import { useState, type FormEvent } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { ApiProblemError } from '@/shared/api/api-error';
import { ErrorState } from '@/components/ui/error-state';
import { exchangeFirebaseToken, firebaseErrorCode, isFirebaseAuthEnabled, loginFirebaseAccount, resendFirebaseVerification } from '@/lib/firebase-auth';

export function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<ApiProblemError>();
  const [pending, setPending] = useState(false);
  const [resending, setResending] = useState(false);
  const [verificationNotice, setVerificationNotice] = useState('');

  async function resendVerification() {
    if (!email.trim() || resending) return;
    setVerificationNotice('');
    setResending(true);
    try {
      if (!password.trim()) throw new Error('FIREBASE_PASSWORD_REQUIRED');
      if (!isFirebaseAuthEnabled()) throw new Error('FIREBASE_WEB_NOT_CONFIGURED');
      await resendFirebaseVerification(email.trim(), password);
      setVerificationNotice('Hesabınızın doğrulanması gerekiyorsa e-posta gönderilecektir. Gelen kutusu ve spam klasörünü kontrol edin.');
    } catch (cause) {
      const code = firebaseErrorCode(cause);
      if (code === 'FIREBASE_WEB_NOT_CONFIGURED') {
        setVerificationNotice('Firebase ile doğrulama şu anda kullanılamıyor. Lütfen sistem yöneticisine başvurun.');
      } else if (code === 'FIREBASE_PASSWORD_REQUIRED') {
        setVerificationNotice('Yeni doğrulama bağlantısı istemek için e-posta ve parolanızı girin.');
      } else if (['auth/user-not-found', 'auth/invalid-credential', 'auth/wrong-password'].includes(code)) {
        setVerificationNotice('Firebase hesabınız doğrulanamadı. E-posta adresinizi ve parolanızı kontrol edin.');
      } else {
        setVerificationNotice('Firebase doğrulama e-postası gönderilemedi. Biraz sonra yeniden deneyin.');
      }
    } finally { setResending(false); }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError(undefined);
    setVerificationNotice('');
    try {
      let response: Response;
      const legacyLogin = async () => fetch('/api/auth/login', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      if (!isFirebaseAuthEnabled()) {
        // Keep password-based accounts created before Firebase available during migration.
        response = await legacyLogin();
      } else {
        try {
          const idToken = await loginFirebaseAccount(email.trim(), password);
          response = await exchangeFirebaseToken(idToken);
        } catch (cause) {
          const code = firebaseErrorCode(cause);
          if (!['auth/user-not-found', 'auth/invalid-credential'].includes(code)) throw cause;
          response = await legacyLogin();
        }
      }
      if (!response.ok) {
        const problem = await response.json() as { code?: string; correlationId?: string };
        throw new ApiProblemError(response.status, problem.code ?? 'LOGIN_FAILED', problem.correlationId);
      }
      const returnTo = searchParams.get('returnTo');
      router.replace(returnTo?.startsWith('/app') ? returnTo : '/app');
    } catch (cause) {
      if (firebaseErrorCode(cause) === 'EMAIL_VERIFICATION_REQUIRED') {
        setVerificationNotice('E-posta adresinizi doğrulamanız gerekiyor. Gelen kutunuzu kontrol edin veya yeni bağlantı isteyin.');
        setError(undefined);
        return;
      }
      setError(cause instanceof ApiProblemError ? cause : new ApiProblemError(502, 'API_UNAVAILABLE'));
    } finally {
      setPending(false);
    }
  }

  return <form onSubmit={submit} className="space-y-5">
    {searchParams.get('verified') === '1' && <p role="status" className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800">E-posta adresiniz doğrulandı. Şimdi giriş yapabilirsiniz.</p>}
    {error && <ErrorState message="Giriş yapılamadı. Bilgilerinizi ve e-posta doğrulamanızı kontrol edin." correlationId={error.correlationId} />}
    {verificationNotice && <p role="status" className="rounded-xl bg-slate-50 p-3 text-sm text-slate-700">{verificationNotice}</p>}
    <label className="block space-y-2 text-sm font-medium text-slate-700">
      <span>E-posta</span>
      <input autoComplete="email" type="email" required value={email} onChange={(event) => setEmail(event.target.value)} className="w-full rounded-xl border border-slate-300 bg-white px-4 py-3 text-base outline-none transition focus:border-teal-600 focus:ring-4 focus:ring-teal-600/10" />
    </label>
    <label className="block space-y-2 text-sm font-medium text-slate-700">
      <span>Parola</span>
      <input autoComplete="current-password" type="password" required value={password} onChange={(event) => setPassword(event.target.value)} className="w-full rounded-xl border border-slate-300 bg-white px-4 py-3 text-base outline-none transition focus:border-teal-600 focus:ring-4 focus:ring-teal-600/10" />
    </label>
    <button disabled={pending} className="w-full rounded-xl bg-teal-800 px-4 py-3 font-semibold text-white transition hover:bg-teal-900 disabled:cursor-wait disabled:opacity-70">
      {pending ? 'Giriş yapılıyor…' : 'Giriş yap'}
    </button>
    <button type="button" disabled={!email.trim() || resending} onClick={() => void resendVerification()} className="w-full text-sm font-medium text-teal-800 underline underline-offset-4 disabled:opacity-50">{resending ? 'Gönderiliyor…' : 'E-postamı doğrulamak için yeni bağlantı gönder'}</button>
  </form>;
}
