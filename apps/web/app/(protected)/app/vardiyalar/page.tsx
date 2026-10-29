'use client';

import { useSession } from '@/components/auth/session-provider';
import { EmptyState } from '@/components/ui/empty-state';
import { ShiftPlanner } from '@/components/scheduling/shift-planner';

export default function ShiftPlanPage() {
  const { workspaces, activeWorkspaceId } = useSession();
  const workspace = workspaces.find((item) => item.id === activeWorkspaceId) ?? workspaces[0];
  if (!workspace) return <EmptyState title="Çalışma alanı seçilmedi" description="Vardiya planını açmak için bir çalışma alanı oluşturun." />;
  return <ShiftPlanner key={workspace.id} workspaceId={workspace.id} canManage={workspace.role === 'OWNER' || workspace.role === 'SCHEDULER'} />;
}
