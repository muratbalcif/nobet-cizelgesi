'use client';

import { useState, type FormEvent } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { ApiProblemError } from '@/shared/api/api-error';
import { ErrorState } from '@/components/ui/error-state';

export function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<ApiProblemError>();
  const [pending, setPending] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError(undefined);
    try {
      const response = await fetch('/api/auth/login', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      if (!response.ok) {
        const problem = await response.json() as { code?: string; correlationId?: string };
        throw new ApiProblemError(response.status, problem.code ?? 'LOGIN_FAILED', problem.correlationId);
      }
      const returnTo = searchParams.get('returnTo');
      router.replace(returnTo?.startsWith('/app') ? returnTo : '/app');
    } catch (cause) {
      setError(cause instanceof ApiProblemError ? cause : new ApiProblemError(502, 'API_UNAVAILABLE'));
    } finally {
      setPending(false);
    }
  }

  return <form onSubmit={submit} className="space-y-5">
    {error && <ErrorState message="Giriş yapılamadı. E-posta veya parolayı kontrol edip yeniden deneyin." correlationId={error.correlationId} />}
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
  </form>;
}
