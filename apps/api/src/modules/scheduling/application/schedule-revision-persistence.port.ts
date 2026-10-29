import { ScheduleRevisionStatus } from '../domain/schedule-status';
import { ScheduleAssignmentCommand } from '../domain/schedule-assignment';

export interface ScheduleRevisionAuditContext {
  readonly actorId: string;
  readonly correlationId: string;
  readonly requestId: string;
  readonly eventId: string;
}

export interface CreateScheduleInput {
  readonly departmentId: string;
  readonly name: string;
  readonly startDate: string;
  readonly endDate: string;
}

export interface ScheduleRevisionPatch {
  readonly startDate: string;
  readonly endDate: string;
}

export interface ScheduleRevisionPersistence {
  createSchedule(organizationId: string, input: CreateScheduleInput, audit: ScheduleRevisionAuditContext): Promise<unknown>;
  prepareDraftShifts(organizationId: string, scheduleId: string, revisionId: string, expectedVersion: number, audit: ScheduleRevisionAuditContext): Promise<unknown>;
  getSchedule(organizationId: string, scheduleId: string): Promise<unknown>;
  listRevisions(organizationId: string, scheduleId: string, page: number, pageSize: number): Promise<unknown>;
  compareRevisions(organizationId: string, scheduleId: string, baseRevisionId: string, targetRevisionId: string): Promise<unknown>;
  forkPublishedRevision(organizationId: string, scheduleId: string, sourceRevisionId: string, expectedVersion: number, audit: ScheduleRevisionAuditContext): Promise<unknown>;
  updateDraftRevision(organizationId: string, scheduleId: string, revisionId: string, expectedVersion: number, patch: ScheduleRevisionPatch, audit: ScheduleRevisionAuditContext): Promise<unknown>;
  transitionRevision(organizationId: string, scheduleId: string, revisionId: string, expectedVersion: number, status: ScheduleRevisionStatus, audit: ScheduleRevisionAuditContext): Promise<unknown>;
  publishRevision(organizationId: string, scheduleId: string, revisionId: string, expectedVersion: number, idempotencyKey: string, audit: ScheduleRevisionAuditContext): Promise<unknown>;
  changeAssignments(organizationId: string, scheduleId: string, revisionId: string, command: ScheduleAssignmentCommand, audit: ScheduleRevisionAuditContext): Promise<unknown>;
  clearRevisionAssignments(organizationId: string, scheduleId: string, revisionId: string, expectedVersion: number, audit: ScheduleRevisionAuditContext): Promise<unknown>;
  clearRevisionShifts(organizationId: string, scheduleId: string, revisionId: string, expectedVersion: number, audit: ScheduleRevisionAuditContext): Promise<unknown>;
  clearMonthShifts(organizationId: string, year: number, month: number, audit: ScheduleRevisionAuditContext): Promise<unknown>;
}

export const SCHEDULE_REVISION_PERSISTENCE = 'SCHEDULE_REVISION_PERSISTENCE';
