'use client';

import { useSession } from '@/components/auth/session-provider';
import { EmptyState } from '@/components/ui/empty-state';
import { CreateWorkspaceForm } from '@/components/workspaces/create-workspace-form';

export default function AppHomePage() {
  const { workspaces } = useSession();
  if (workspaces.length === 0) return <section className="space-y-8">
    <div><p className="text-sm font-semibold text-teal-800">İLK ADIM</p><h1 className="mt-2 text-3xl font-semibold tracking-tight text-slate-950">Birim çalışma alanınızı oluşturun</h1><p className="mt-3 max-w-2xl text-slate-600">Hastane ve birim bilgileri bu çalışma alanını tanımlar. Üyelik ve erişim, sunucuda doğrulanan rolünüze bağlıdır.</p></div>
    <div className="rounded-3xl border border-slate-200 bg-white p-6 sm:p-8"><EmptyState title="Henüz bir çalışma alanınız yok" description="İlk birim çalışma alanınızı oluşturarak nöbet planlamasına başlayın." /><div className="mt-7 border-t border-slate-100 pt-7"><CreateWorkspaceForm /></div></div>
  </section>;

  return <section className="space-y-8">
    <div><p className="text-sm font-semibold text-teal-800">ÇALIŞMA ALANINIZ</p><h1 className="mt-2 text-3xl font-semibold tracking-tight text-slate-950">Nöbet planlamasına hazırız</h1><p className="mt-3 max-w-2xl text-slate-600">Birim çalışma alanınız doğrulandı. Planlama araçları sonraki adımlarda burada yer alacak.</p></div>
    <div className="grid gap-4 sm:grid-cols-2">{workspaces.map((workspace) => <article key={workspace.id} className="rounded-2xl border border-slate-200 bg-white p-6"><p className="text-sm text-slate-500">{workspace.unitName}</p><h2 className="mt-1 text-xl font-semibold text-slate-950">{workspace.name}</h2><p className="mt-3 text-sm text-slate-600">Saat dilimi: {workspace.timezone}</p><p className="mt-1 text-sm text-slate-600">Rolünüz: {workspace.role === 'OWNER' ? 'Birim yöneticisi' : workspace.role === 'SCHEDULER' ? 'Planlayıcı' : 'Görüntüleyici'}</p></article>)}</div>
  </section>;
}
