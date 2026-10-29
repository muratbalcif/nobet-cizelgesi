/** Access rules are pure domain policy; token validation and membership loading belong to application/infrastructure. */
export type WorkspaceRole = 'OWNER' | 'SCHEDULER' | 'VIEWER';
export type WorkspacePermission = 'workspace:manage' | 'staff:manage' | 'schedule:read' | 'schedule:edit' | 'schedule:generate' | 'schedule:publish' | 'schedule:export';
export interface Membership {
  readonly userId: string;
  readonly workspaceId: string;
  readonly role: WorkspaceRole;
  readonly active: boolean;
}
const grants: Record<WorkspaceRole, readonly WorkspacePermission[]> = {
  OWNER: ['workspace:manage', 'staff:manage', 'schedule:read', 'schedule:edit', 'schedule:generate', 'schedule:publish', 'schedule:export'],
  SCHEDULER: ['staff:manage', 'schedule:read', 'schedule:edit', 'schedule:generate', 'schedule:export'],
  VIEWER: ['schedule:read'],
};
export function permissionsForRole(role: WorkspaceRole): readonly WorkspacePermission[] {
  return grants[role];
}
/** Always compare resource workspace with server-verified membership; never authorize from a client-selected ID alone. */
export function mayAccess(membership: Membership | null, resourceWorkspaceId: string, permission: WorkspacePermission): boolean {
  if (!membership || !membership.active || !resourceWorkspaceId) return false;
  return membership.workspaceId === resourceWorkspaceId && grants[membership.role].includes(permission);
}
