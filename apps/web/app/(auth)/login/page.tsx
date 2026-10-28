import Link from 'next/link';
import { Suspense } from 'react';
import { LoginForm } from '@/components/auth/login-form';
import { LoadingState } from '@/components/ui/loading-state';

export default function LoginPage() {
  return <main className="mx-auto grid min-h-[calc(100vh-88px)] max-w-6xl items-center gap-12 px-5 py-12 md:grid-cols-[1.1fr_0.9fr] md:px-8">
    <section className="max-w-xl">
      <p className="mb-5 inline-flex rounded-full bg-teal-100 px-3 py-1 text-xs font-semibold tracking-wide text-teal-900">SAĞLIK EKİPLERİ İÇİN</p>
      <h1 className="text-4xl font-semibold leading-tight tracking-tight text-slate-950 sm:text-5xl">Nöbet çizelgenizi yönetin</h1>
      <p className="mt-5 max-w-lg text-lg leading-8 text-slate-600">Birim ekibinizin çalışma alanını güvenle oluşturun ve nöbet planlamasına tek yerden başlayın.</p>
      <p className="mt-8 text-sm text-slate-500">Çalışma alanları üyelik ve rol bilgisine göre ayrılır.</p>
    </section>
    <section className="w-full rounded-3xl border border-slate-200 bg-white p-6 shadow-sm sm:p-9">
      <h2 className="text-2xl font-semibold text-slate-950">Tekrar hoş geldiniz</h2>
      <p className="mt-2 text-sm text-slate-600">Hesabınıza giriş yaparak devam edin.</p>
      <div className="mt-7"><Suspense fallback={<LoadingState label="Giriş formu yükleniyor" />}><LoginForm /></Suspense></div>
      <p className="mt-6 text-center text-sm text-slate-600">Hesabınız yok mu? <Link className="font-semibold text-teal-800 underline-offset-4 hover:underline" href="/register">Kayıt olun</Link></p>
    </section>
  </main>;
}
