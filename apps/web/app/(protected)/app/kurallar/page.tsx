'use client';

import { useSession } from '@/components/auth/session-provider';
import { EmptyState } from '@/components/ui/empty-state';
import { RuleSettings } from '@/components/policies/rule-settings';

export default function RuleSettingsPage() {
  const { workspaces, activeWorkspaceId } = useSession();
  const workspace = workspaces.find((item) => item.id === activeWorkspaceId) ?? workspaces[0];
  if (!workspace) return <EmptyState title="Çalışma alanı seçilmedi" description="Kural ayarlarını açmak için bir çalışma alanı oluşturun." />;
  return <RuleSettings key={workspace.id} workspaceId={workspace.id} canManage={workspace.role === 'OWNER' || workspace.role === 'SCHEDULER'} />;
}
