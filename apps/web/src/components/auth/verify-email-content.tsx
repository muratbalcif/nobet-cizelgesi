'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { LoadingState } from '@/components/ui/loading-state';

export function VerifyEmailContent() {
  const params = useSearchParams();
  const token = params.get('token');
  const [state, setState] = useState<'loading' | 'success' | 'error'>(token ? 'loading' : 'error');
  const attemptedToken = useRef<string | null>(null);

  useEffect(() => {
    if (!token || attemptedToken.current === token) return;
    attemptedToken.current = token;
    void fetch('/api/auth/verify-email', {
      method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token }),
    }).then((response) => setState(response.ok ? 'success' : 'error')).catch(() => setState('error'));
  }, [token]);

  return <main className="mx-auto flex min-h-[calc(100vh-88px)] max-w-xl items-center px-5 py-12">
    <section className="w-full rounded-3xl border border-slate-200 bg-white p-8 text-center shadow-sm">
      {state === 'loading' && <LoadingState label="E-posta doğrulanıyor" />}
      {state === 'success' && <><h1 className="text-2xl font-semibold text-slate-950">E-posta adresiniz doğrulandı</h1><p className="mt-3 text-slate-600">Hesabınız hazır. Giriş yaptıktan sonra kurumunuzu ve sektörünüzü seçerek ilk çalışma alanınızı oluşturabilirsiniz.</p><Link className="mt-6 inline-block rounded-xl bg-teal-800 px-5 py-3 font-semibold text-white" href="/login">Giriş yap</Link></>}
      {state === 'error' && <><h1 className="text-2xl font-semibold text-slate-950">Doğrulama bağlantısı geçersiz</h1><p className="mt-3 text-slate-600">Bağlantı süresi dolmuş olabilir. Yeni bir doğrulama e-postası isteyin.</p><Link className="mt-6 inline-block font-semibold text-teal-800 hover:underline" href="/login">Giriş ekranından yeni doğrulama bağlantısı iste</Link></>}
    </section>
  </main>;
}
