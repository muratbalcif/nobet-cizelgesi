'use client';

import { useSession } from '@/components/auth/session-provider';
import { EmptyState } from '@/components/ui/empty-state';
import { AvailabilityCalendar } from '@/components/availability/availability-calendar';

export default function AvailabilityPage() {
  const { workspaces, activeWorkspaceId } = useSession();
  const workspace = workspaces.find((item) => item.id === activeWorkspaceId) ?? workspaces[0];
  if (!workspace) return <EmptyState title="Çalışma alanı seçilmedi" description="İzin takvimini açmak için bir çalışma alanı oluşturun." />;
  return <AvailabilityCalendar key={workspace.id} workspaceId={workspace.id} canManage={workspace.role === 'OWNER' || workspace.role === 'SCHEDULER'} />;
}
