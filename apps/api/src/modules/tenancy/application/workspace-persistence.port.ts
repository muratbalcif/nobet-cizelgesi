import { WorkspaceRole } from '../domain/access-policy';

export interface WorkspaceRecord {
  id: string;
  name: string;
  unitName: string;
  timezone: string;
}

export interface WorkspaceMembershipRecord {
  userId: string;
  organizationId: string;
  role: WorkspaceRole;
  active: boolean;
}

export interface WorkspaceListRecord extends WorkspaceRecord {
  role: WorkspaceRole;
}

export interface WorkspaceAuditContext {
  actorId: string;
  correlationId: string;
  requestId: string;
  eventId: string;
}

export interface WorkspacePersistence {
  createForOwner(userId: string, name: string, unitName: string, timezone: string, audit: WorkspaceAuditContext): Promise<WorkspaceRecord>;
  listForUser(userId: string): Promise<WorkspaceListRecord[]>;
  findInTenant(workspaceId: string, organizationId: string): Promise<WorkspaceRecord | null>;
  findMembership(userId: string, organizationId: string): Promise<WorkspaceMembershipRecord | null>;
}

export const WORKSPACE_PERSISTENCE = 'WORKSPACE_PERSISTENCE';
