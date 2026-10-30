import { NeedDayType, ShiftPeriod } from '../domain/shift-plan-policy';

export interface SchedulingAuditContext {
  readonly actorId: string;
  readonly correlationId: string;
  readonly requestId: string;
  readonly eventId: string;
}

export interface ShiftTypeInput {
  readonly code: string;
  readonly name: string;
  readonly startMinute: number;
  readonly durationMinutes: number;
  readonly period: ShiftPeriod;
}

export type ShiftTypePatch = Partial<ShiftTypeInput>;

export interface ShiftNeedRuleInput {
  readonly shiftTypeId: string;
  readonly dayType: NeedDayType;
  readonly weekday?: number;
  readonly requiredCount: number;
  readonly profession?: 'DOCTOR' | 'NURSE' | 'MIDWIFE' | 'TECHNICIAN' | 'OTHER';
  readonly jobCategoryId?: string;
  readonly requiredSkillCode?: string;
}

export type ShiftNeedRulePatch = Partial<ShiftNeedRuleInput>;

export interface WorkspaceHolidayInput {
  readonly date: string;
  readonly name: string;
}

export interface ShiftPlanPersistence {
  listShiftTypes(organizationId: string): Promise<unknown>;
  createShiftType(organizationId: string, input: ShiftTypeInput, audit: SchedulingAuditContext): Promise<unknown>;
  updateShiftType(organizationId: string, id: string, input: ShiftTypePatch, audit: SchedulingAuditContext): Promise<unknown>;
  setShiftTypeActive(organizationId: string, id: string, active: boolean, audit: SchedulingAuditContext): Promise<unknown>;
  listNeedRules(organizationId: string): Promise<unknown>;
  createNeedRule(organizationId: string, input: ShiftNeedRuleInput, audit: SchedulingAuditContext): Promise<unknown>;
  updateNeedRule(organizationId: string, id: string, input: ShiftNeedRulePatch, audit: SchedulingAuditContext): Promise<unknown>;
  setNeedRuleActive(organizationId: string, id: string, active: boolean, audit: SchedulingAuditContext): Promise<unknown>;
  listHolidays(organizationId: string): Promise<unknown>;
  createHoliday(organizationId: string, input: WorkspaceHolidayInput, audit: SchedulingAuditContext): Promise<unknown>;
  updateHoliday(organizationId: string, id: string, input: Partial<WorkspaceHolidayInput>, audit: SchedulingAuditContext): Promise<unknown>;
  setHolidayActive(organizationId: string, id: string, active: boolean, audit: SchedulingAuditContext): Promise<unknown>;
  listDailyNeeds(organizationId: string, from: string, to: string): Promise<unknown>;
}

export const SHIFT_PLAN_PERSISTENCE = 'SHIFT_PLAN_PERSISTENCE';
