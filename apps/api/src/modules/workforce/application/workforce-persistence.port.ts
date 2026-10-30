import { Profession } from '@prisma/client';
import { EmployeeImportMapping, EmployeeImportRowResult, EmployeeImportSourceRow, EmployeeImportWorkspaceEmployee, EmployeeImportDepartment } from '../domain/employee-import';

export interface EmployeeAuditContext {
  actorId: string;
  correlationId: string;
  requestId: string;
  eventId: string;
}

export interface EmployeeImportAuditContext {
  actorId: string;
  correlationId: string;
  requestId: string;
}

export interface EmployeeImportSnapshot {
  employees: EmployeeImportWorkspaceEmployee[];
  departments: EmployeeImportDepartment[];
}

export interface EmployeeImportStoredRow {
  sourceRow: number;
  status: 'IMPORTED' | 'INVALID' | 'DUPLICATE';
  employeeId?: string;
  errorCodes: string[];
}

export interface EmployeeImportSummary {
  total: number;
  imported: number;
  invalid: number;
  duplicate: number;
}

export interface EmployeeImportResult {
  idempotencyKey: string;
  contentHash: string;
  replayed: boolean;
  summary: EmployeeImportSummary;
  rows: EmployeeImportStoredRow[];
}

export interface EmployeeInput {
  fullName: string;
  profession?: Profession;
  jobCategoryId?: string;
  skills: string[];
  fte: number;
  departmentId?: string;
}

export type EmployeePatch = Partial<EmployeeInput>;

export interface EmployeeListQuery {
  search?: string;
  profession?: Profession;
  jobCategoryId?: string;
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
  getImportSnapshot(organizationId: string): Promise<EmployeeImportSnapshot>;
  commitImport(organizationId: string, actorId: string, idempotencyKey: string, contentHash: string, rows: readonly EmployeeImportSourceRow[], mapping: EmployeeImportMapping, audit: EmployeeImportAuditContext): Promise<EmployeeImportResult>;
}

export const WORKFORCE_PERSISTENCE = 'WORKFORCE_PERSISTENCE';
