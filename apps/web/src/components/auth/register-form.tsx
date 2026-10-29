'use client';

import { useState, type FormEvent } from 'react';
import { ApiProblemError } from '@/shared/api/api-error';
import { ErrorState } from '@/components/ui/error-state';

export function RegisterForm() {
  const [message, setMessage] = useState('');
  const [error, setError] = useState<ApiProblemError>();
  const [pending, setPending] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError(undefined);
    setMessage('');
    const form = new FormData(event.currentTarget);
    try {
      const response = await fetch('/api/auth/register', {
        method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: form.get('email'), password: form.get('password') }),
      });
      const payload = await response.json() as { message?: string; code?: string; correlationId?: string };
      if (!response.ok) throw new ApiProblemError(response.status, payload.code ?? 'REGISTRATION_FAILED', payload.correlationId);
      setMessage(payload.message ?? 'E-posta adresinizi doğrulamak için gönderdiğimiz bağlantıyı kontrol edin.');
    } catch (cause) {
      setError(cause instanceof ApiProblemError ? cause : new ApiProblemError(502, 'API_UNAVAILABLE'));
    } finally { setPending(false); }
  }

  return <form onSubmit={submit} className="space-y-5">
    {error && <ErrorState message="Kayıt tamamlanamadı. Bilgileri kontrol edip yeniden deneyin." correlationId={error.correlationId} />}
    {message && <p role="status" className="rounded-xl bg-teal-50 p-4 text-sm text-teal-900">{message}</p>}
    <label className="block space-y-2 text-sm font-medium text-slate-700"><span>E-posta</span><input name="email" type="email" autoComplete="email" required className="w-full rounded-xl border border-slate-300 px-4 py-3" /></label>
    <label className="block space-y-2 text-sm font-medium text-slate-700"><span>Parola</span><input name="password" type="password" autoComplete="new-password" minLength={12} required className="w-full rounded-xl border border-slate-300 px-4 py-3" /></label>
    <button disabled={pending} className="w-full rounded-xl bg-teal-800 px-4 py-3 font-semibold text-white disabled:opacity-70">{pending ? 'Hesap oluşturuluyor…' : 'Hesap oluştur'}</button>
  </form>;
}
