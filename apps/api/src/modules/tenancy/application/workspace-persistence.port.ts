import { WorkspaceRole } from '../domain/access-policy';

export interface WorkspaceRecord {
  id: string;
  name: string;
  unitName: string;
  timezone: string;
  industryCode: string;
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

export interface WorkspaceDashboardSnapshot {
  workspace: WorkspaceRecord;
  personnel: { total: number; active: number; onLeave: number };
  upcomingShifts: {
    count: number;
    items: Array<{
      id: string;
      startsAt: Date;
      endsAt: Date;
      shiftName: string;
      scheduleName: string;
      requiredCount: number;
      assignedCount: number;
    }>;
  };
  missingDefinitions: Array<'departments' | 'employees' | 'shiftTypes' | 'rules'>;
}

export interface WorkspacePersistence {
  listIndustryProfiles(): Promise<Array<{ code: string; displayName: string }>>;
  listDepartments(organizationId: string): Promise<Array<{ id: string; name: string }>>;
  createDepartment(organizationId: string, name: string, audit: WorkspaceAuditContext): Promise<{ id: string; name: string }>;
  createForOwner(userId: string, name: string, unitName: string, timezone: string, industryCode: string, audit: WorkspaceAuditContext): Promise<WorkspaceRecord>;
  listForUser(userId: string): Promise<WorkspaceListRecord[]>;
  findInTenant(workspaceId: string, organizationId: string): Promise<WorkspaceRecord | null>;
  findMembership(userId: string, organizationId: string): Promise<WorkspaceMembershipRecord | null>;
  getDashboardSnapshot(organizationId: string, now: Date): Promise<WorkspaceDashboardSnapshot | null>;
}

export const WORKSPACE_PERSISTENCE = 'WORKSPACE_PERSISTENCE';
