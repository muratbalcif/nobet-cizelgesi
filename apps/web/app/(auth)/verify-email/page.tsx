import { Suspense } from 'react';
import { LoadingState } from '@/components/ui/loading-state';
import { VerifyEmailContent } from '@/components/auth/verify-email-content';

export default function VerifyEmailPage() {
  return <Suspense fallback={<main className="mx-auto flex min-h-[calc(100vh-88px)] max-w-xl items-center px-5 py-12"><LoadingState label="E-posta doğrulama sayfası yükleniyor" /></main>}><VerifyEmailContent /></Suspense>;
}
