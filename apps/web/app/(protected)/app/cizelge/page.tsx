'use client';

import { useSession } from '@/components/auth/session-provider';
import { EmptyState } from '@/components/ui/empty-state';
import { ScheduleCalendar } from '@/components/scheduling/schedule-calendar';

export default function ScheduleCalendarPage() {
  const { workspaces, activeWorkspaceId } = useSession();
  const workspace = workspaces.find((item) => item.id === activeWorkspaceId) ?? workspaces[0];
  if (!workspace) return <EmptyState title="Çalışma alanı seçilmedi" description="Nöbet çizelgesini açmak için bir çalışma alanı oluşturun." />;
  return <ScheduleCalendar key={workspace.id} workspaceId={workspace.id} timezone={workspace.timezone} />;
}
