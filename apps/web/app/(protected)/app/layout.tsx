'use client';

import Link from 'next/link';
import { SessionProvider, useSession } from '@/components/auth/session-provider';
import { LogoutButton } from '@/components/auth/logout-button';
import { WorkspaceSwitcher } from '@/components/workspaces/workspace-switcher';
import { LoadingState } from '@/components/ui/loading-state';
import { ErrorState } from '@/components/ui/error-state';

function ProtectedShell({ children }: { children: React.ReactNode }) {
  const { status, workspaces, activeWorkspaceId, setActiveWorkspace, error, refreshSession } = useSession();
  if (status === 'loading') return <main className="mx-auto max-w-7xl px-5 py-16"><LoadingState label="Oturumunuz doğrulanıyor" /></main>;
  if (status === 'unauthenticated') return <main className="mx-auto max-w-7xl px-5 py-16"><LoadingState label="Giriş sayfasına yönlendiriliyorsunuz" /></main>;
  if (status === 'error') return <main className="mx-auto max-w-3xl px-5 py-16"><ErrorState message="Çalışma alanlarına ulaşılamıyor. Bağlantıyı kontrol edip tekrar deneyin." correlationId={error?.correlationId} onRetry={() => void refreshSession()} /></main>;
  return <>
    <header className="border-b border-slate-200 bg-white">
      <div className="mx-auto flex max-w-7xl min-w-0 flex-col gap-3 px-5 py-4 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-4 sm:px-8">
        <Link href="/app" className="text-lg font-semibold tracking-tight text-slate-950">Nöbet <span className="text-teal-800">Çizelgesi</span></Link>
        <div className="flex min-w-0 items-center gap-3"><WorkspaceSwitcher workspaces={workspaces} value={activeWorkspaceId} onChange={setActiveWorkspace} /><LogoutButton /></div>
      </div>
      <nav aria-label="Birim bölümleri" className="mx-auto flex max-w-7xl gap-2 overflow-x-auto px-5 pb-3 sm:px-8">
        <Link href="/app" className="min-h-10 rounded-lg px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100">Genel bakış</Link>
        <Link href="/app/personel" className="min-h-10 rounded-lg px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100">Personel</Link>
        <Link href="/app/izinler" className="min-h-10 rounded-lg px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100">İzin ve uygunluk</Link>
        <Link href="/app/cizelge" className="min-h-10 rounded-lg px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100">Nöbet çizelgesi</Link>
        <Link href="/app/vardiyalar" className="min-h-10 rounded-lg px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100">Vardiya planı</Link>
        <Link href="/app/gecici-personel" className="min-h-10 rounded-lg px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100">Geçici personel</Link>
        <Link href="/app/kurallar" className="min-h-10 rounded-lg px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100">Kural ayarları</Link>
      </nav>
    </header>
    <main className="mx-auto min-h-[calc(100vh-72px)] max-w-7xl overflow-x-hidden px-5 py-8 sm:px-8 sm:py-12">{children}</main>
  </>;
}

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return <SessionProvider><ProtectedShell>{children}</ProtectedShell></SessionProvider>;
}
