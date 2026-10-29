'use client';

import { useSession } from '@/components/auth/session-provider';
import { EmptyState } from '@/components/ui/empty-state';
import { TemporaryStaffingList } from '@/components/temporary-staffing/temporary-staffing-list';

export default function TemporaryStaffingPage() {
  const { workspaces, activeWorkspaceId } = useSession();
  const workspace = workspaces.find((item) => item.id === activeWorkspaceId) ?? workspaces[0];
  if (!workspace) return <EmptyState title="Çalışma alanı seçilmedi" description="Geçici personel kayıtlarını açmak için bir çalışma alanı oluşturun." />;
  return <TemporaryStaffingList key={workspace.id} workspaceId={workspace.id} timeZone={workspace.timezone} canManage={workspace.role === 'OWNER' || workspace.role === 'SCHEDULER'} />;
}
