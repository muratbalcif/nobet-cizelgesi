import { Profession } from '@prisma/client';

export interface EmployeeAuditContext {
  actorId: string;
  correlationId: string;
  requestId: string;
  eventId: string;
}

export interface EmployeeInput {
  fullName: string;
  profession: Profession;
  skills: string[];
  fte: number;
  departmentId?: string;
}

export type EmployeePatch = Partial<EmployeeInput>;

export interface EmployeeListQuery {
  search?: string;
  profession?: Profession;
  skillCode?: string;
  active?: boolean;
  page: number;
  pageSize: number;
  skip?: number;
}

export interface WorkforcePersistence {
  create(organizationId: string, input: EmployeeInput, audit: EmployeeAuditContext): Promise<unknown>;
  list(organizationId: string, query: EmployeeListQuery): Promise<unknown>;
  find(organizationId: string, employeeId: string): Promise<unknown>;
  update(organizationId: string, employeeId: string, patch: EmployeePatch, audit: EmployeeAuditContext): Promise<unknown>;
  setActive(organizationId: string, employeeId: string, active: boolean, audit: EmployeeAuditContext): Promise<unknown>;
}

export const WORKFORCE_PERSISTENCE = 'WORKFORCE_PERSISTENCE';
