'use client';

import { useSession } from '@/components/auth/session-provider';
import { EmployeeList } from '@/components/workforce/employee-list';
import { EmptyState } from '@/components/ui/empty-state';

export default function PersonnelPage() {
  const { workspaces, activeWorkspaceId } = useSession();
  const workspace = workspaces.find((item) => item.id === activeWorkspaceId) ?? workspaces[0];
  if (!workspace) return <EmptyState title="Çalışma alanı seçilmedi" description="Personel listesini açmak için bir çalışma alanı oluşturun." />;
  return <EmployeeList key={workspace.id} workspaceId={workspace.id} canManage={workspace.role === 'OWNER' || workspace.role === 'SCHEDULER'} />;
}
