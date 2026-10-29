import Link from 'next/link';
import { RegisterForm } from '@/components/auth/register-form';

export default function RegisterPage() {
  return <main className="mx-auto min-h-[calc(100vh-88px)] max-w-xl px-5 py-12 sm:px-8">
    <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm sm:p-9">
      <p className="text-sm font-semibold text-teal-800">Nöbet Çizelgesi</p>
      <h1 className="mt-3 text-3xl font-semibold text-slate-950">Hesabınızı oluşturun</h1>
      <p className="mt-2 text-slate-600">Başlamak için e-posta adresinizi ve güçlü bir parola belirleyin.</p>
      <div className="mt-7"><RegisterForm /></div>
      <p className="mt-6 text-center text-sm text-slate-600">Zaten hesabınız var mı? <Link className="font-semibold text-teal-800 hover:underline" href="/login">Giriş yapın</Link></p>
    </section>
  </main>;
}
