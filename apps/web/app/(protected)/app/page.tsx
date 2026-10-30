'use client';

import { useSession } from '@/components/auth/session-provider';
import { EmptyState } from '@/components/ui/empty-state';
import { CreateWorkspaceForm } from '@/components/workspaces/create-workspace-form';
import { WorkspaceDashboard } from '@/components/dashboard/workspace-dashboard';

export default function AppHomePage() {
  const { workspaces } = useSession();
  if (workspaces.length === 0) return <section className="space-y-8">
    <div><p className="text-sm font-semibold text-teal-800">İLK ADIM</p><h1 className="mt-2 text-3xl font-semibold tracking-tight text-slate-950">Kurumunuzu ve ilk çalışma alanınızı oluşturun</h1><p className="mt-3 max-w-2xl text-slate-600">Hesabınız doğrulandı. Kurumunuzun sektörünü, ilk birimini ve saat dilimini belirleyin. Deneme aboneliği kurum oluşturulurken başlatılır; bu aşamada ödeme bilgisi istenmez.</p></div>
    <div className="rounded-3xl border border-slate-200 bg-white p-6 sm:p-8"><EmptyState title="Henüz bir çalışma alanınız yok" description="İlk birim çalışma alanınızı oluşturarak nöbet planlamasına başlayın." /><div className="mt-7 border-t border-slate-100 pt-7"><CreateWorkspaceForm /></div></div>
  </section>;

  return <WorkspaceDashboard />;
}
