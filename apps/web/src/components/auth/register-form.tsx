'use client';

import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { ApiProblemError } from '@/shared/api/api-error';
import { ErrorState } from '@/components/ui/error-state';
import { firebaseErrorCode, isFirebaseAuthEnabled, registerFirebaseAccount, resendFirebaseVerification } from '@/lib/firebase-auth';

export function RegisterForm() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState<ApiProblemError>();
  const [pending, setPending] = useState(false);
  const [resending, setResending] = useState(false);
  const [resendPassword, setResendPassword] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(undefined);
    setNotice('');
    if (password !== confirm || password.length < 12) {
      setNotice('Parolaların eşleştiğinden ve en az 12 karakter kullandığınızdan emin olun.');
      return;
    }
    setPending(true);
    try {
      let verificationSent = true;
      if (isFirebaseAuthEnabled()) verificationSent = await registerFirebaseAccount(email.trim(), password);
      else {
        const response = await fetch('/api/auth/register', {
          method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ email: email.trim(), password }),
        });
        const payload = await response.json() as { code?: string; correlationId?: string };
        if (!response.ok) throw new ApiProblemError(response.status, payload.code ?? 'REGISTRATION_FAILED', payload.correlationId);
      }
      setSubmitted(true);
      if (!verificationSent) setNotice('Hesabınız oluşturuldu ancak doğrulama e-postası gönderilemedi. Parolanızla yeni bağlantı isteyin.');
      setPassword('');
      setConfirm('');
    } catch (cause) {
      setError(cause instanceof ApiProblemError ? cause : new ApiProblemError(502, 'API_UNAVAILABLE'));
    } finally { setPending(false); }
  }

  async function resend() {
    setError(undefined);
    setNotice('');
    setResending(true);
    try {
      try {
        if (!isFirebaseAuthEnabled()) throw new Error('FIREBASE_WEB_NOT_CONFIGURED');
        await resendFirebaseVerification(email.trim(), resendPassword);
      } catch (cause) {
        const code = firebaseErrorCode(cause);
        if (!['auth/user-not-found', 'auth/invalid-credential', 'FIREBASE_WEB_NOT_CONFIGURED'].includes(code)) throw cause;
        const response = await fetch('/api/auth/resend-verification', {
          method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ email: email.trim() }),
        });
        if (!response.ok) {
          const problem = await response.json() as { code?: string; correlationId?: string };
          throw new ApiProblemError(response.status, problem.code ?? 'RESEND_FAILED', problem.correlationId);
        }
      }
      setNotice('Hesabınızın doğrulanması gerekiyorsa yeni bir bağlantı gönderilecektir. Spam klasörünü de kontrol edin.');
    } catch (cause) {
      setError(cause instanceof ApiProblemError ? cause : new ApiProblemError(502, 'API_UNAVAILABLE'));
    } finally { setResending(false); }
  }

  if (submitted) return <section aria-label="E-posta doğrulama adımı" className="space-y-5">
    <ol className="flex flex-wrap gap-3 text-sm font-medium text-slate-600">
      <li className="text-emerald-700">1. Hesap bilgileri ✓</li>
      <li className="text-teal-900">2. E-posta doğrulama</li>
      <li>3. Kurum kurulumu</li>
    </ol>
    <div className="rounded-2xl border border-teal-200 bg-teal-50 p-5">
      <h2 className="text-xl font-semibold text-slate-950">E-posta adresinizi kontrol edin</h2>
      <p className="mt-2 text-sm text-slate-700">Adresiniz kayıt için uygunsa <strong>{email.trim()}</strong> adresine doğrulama bağlantısı gönderdik. Bağlantı 24 saat geçerlidir.</p>
      <p className="mt-2 text-sm text-slate-700">Bağlantıyı açtıktan sonra giriş yapın. Kurum ve sektör seçimiyle devam edeceksiniz.</p>
    </div>
    <label className="block space-y-2 text-sm font-medium text-slate-700"><span>Yeni doğrulama bağlantısı için parolanız</span>
      <input type="password" autoComplete="current-password" value={resendPassword} onChange={event => setResendPassword(event.target.value)} className="w-full rounded-xl border border-slate-300 px-4 py-3" /></label>
    {notice && <p role="status" className="text-sm text-teal-900">{notice}</p>}
    {error && <ErrorState message="İşlem tamamlanamadı. Biraz sonra yeniden deneyin." correlationId={error.correlationId}/>}
    <button type="button" onClick={() => void resend()} disabled={resending || !resendPassword}
      className="w-full rounded-xl border border-teal-800 px-4 py-3 font-semibold text-teal-900 disabled:opacity-60">
      {resending ? 'Gönderiliyor…' : 'Doğrulama e-postasını yeniden gönder'}
    </button>
    <Link href="/login" className="block text-center font-semibold text-teal-800 underline underline-offset-4">Doğruladım, giriş yap</Link>
    <button type="button" className="block w-full text-center text-sm text-slate-600 underline"
      onClick={() => { setSubmitted(false); setNotice(''); }}>Farklı e-posta kullan</button>
  </section>;

  return <form onSubmit={submit} className="space-y-5">
    <ol aria-label="Üyelik adımları" className="flex flex-wrap gap-3 text-sm text-slate-600">
      <li className="font-semibold text-teal-900">1. Hesap</li>
      <li>2. E-posta doğrulama</li>
      <li>3. Kurum kurulumu</li>
    </ol>
    <p className="text-sm text-slate-600">Önce kişisel hesabınızı oluşturun. Kurumunuzu ve sektörünüzü giriş yaptıktan sonra seçebilirsiniz.</p>
    {error && <ErrorState message="Kayıt tamamlanamadı. Bilgileri kontrol edip yeniden deneyin." correlationId={error.correlationId}/>}
    {notice && <p role="alert" className="text-sm text-rose-800">{notice}</p>}
    <label className="block space-y-2 text-sm font-medium text-slate-700"><span>İş e-postası</span>
      <input name="email" type="email" autoComplete="email" required maxLength={254} value={email}
        onChange={e => setEmail(e.target.value)} className="w-full rounded-xl border border-slate-300 px-4 py-3"/></label>
    <label className="block space-y-2 text-sm font-medium text-slate-700"><span>Parola (en az 12 karakter)</span>
      <input name="password" type="password" autoComplete="new-password" minLength={12} maxLength={128} required
        value={password} onChange={e => setPassword(e.target.value)} className="w-full rounded-xl border border-slate-300 px-4 py-3"/></label>
    <label className="block space-y-2 text-sm font-medium text-slate-700"><span>Parolayı doğrula</span>
      <input name="confirmPassword" type="password" autoComplete="new-password" minLength={12} maxLength={128} required
        value={confirm} onChange={e => setConfirm(e.target.value)} className="w-full rounded-xl border border-slate-300 px-4 py-3"/></label>
    <button disabled={pending} className="w-full rounded-xl bg-teal-800 px-4 py-3 font-semibold text-white disabled:opacity-70">
      {pending ? 'Hesap oluşturuluyor…' : 'Hesap oluştur ve doğrulamaya geç'}
    </button>
    <p className="text-center text-sm text-slate-600">Zaten hesabınız var mı? <Link href="/login" className="font-semibold text-teal-800 underline">Giriş yap</Link></p>
  </form>;
}
