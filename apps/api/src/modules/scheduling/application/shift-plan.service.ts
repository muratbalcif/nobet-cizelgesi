import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { ActorContext } from '../../tenancy/application/actor-context';
import { RequestContext } from '../../../shared/http/request-context';
import { normalizeSkillLabel } from '../../../shared/domain/skill-label';
import { validateNeedRule, validateShiftType } from '../domain/shift-plan-policy';
import {
  SHIFT_PLAN_PERSISTENCE,
  ShiftNeedRuleInput,
  ShiftPlanPersistence,
  ShiftTypeInput,
  WorkspaceHolidayInput,
} from './shift-plan-persistence.port';

const DAY_MS = 24 * 60 * 60 * 1000;

@Injectable()
export class ShiftPlanService {
  constructor(@Inject(SHIFT_PLAN_PERSISTENCE) private readonly persistence: ShiftPlanPersistence) {}

  listShiftTypes(workspaceId: string) { return this.persistence.listShiftTypes(workspaceId); }

  createShiftType(actor: ActorContext, workspaceId: string, input: ShiftTypeInput, request: RequestContext) {
    this.validateShiftTypeInput(input);
    return this.persistence.createShiftType(workspaceId, this.normalizeShiftType(input), this.audit(actor, request));
  }

  updateShiftType(actor: ActorContext, workspaceId: string, id: string, input: ShiftTypeInput, request: RequestContext) {
    this.validateShiftTypeInput(input);
    return this.persistence.updateShiftType(workspaceId, id, this.normalizeShiftType(input), this.audit(actor, request));
  }

  setShiftTypeActive(actor: ActorContext, workspaceId: string, id: string, active: boolean, request: RequestContext) {
    return this.persistence.setShiftTypeActive(workspaceId, id, active, this.audit(actor, request));
  }

  listNeedRules(workspaceId: string) { return this.persistence.listNeedRules(workspaceId); }

  createNeedRule(actor: ActorContext, workspaceId: string, input: ShiftNeedRuleInput, request: RequestContext) {
    this.validateNeedRuleInput(input);
    return this.persistence.createNeedRule(workspaceId, this.normalizeNeedRule(input), this.audit(actor, request));
  }

  updateNeedRule(actor: ActorContext, workspaceId: string, id: string, input: ShiftNeedRuleInput, request: RequestContext) {
    this.validateNeedRuleInput(input);
    return this.persistence.updateNeedRule(workspaceId, id, this.normalizeNeedRule(input), this.audit(actor, request));
  }

  setNeedRuleActive(actor: ActorContext, workspaceId: string, id: string, active: boolean, request: RequestContext) {
    return this.persistence.setNeedRuleActive(workspaceId, id, active, this.audit(actor, request));
  }

  listHolidays(workspaceId: string) { return this.persistence.listHolidays(workspaceId); }

  createHoliday(actor: ActorContext, workspaceId: string, input: WorkspaceHolidayInput, request: RequestContext) {
    this.validateHoliday(input);
    return this.persistence.createHoliday(workspaceId, { date: input.date, name: input.name.trim() }, this.audit(actor, request));
  }

  updateHoliday(actor: ActorContext, workspaceId: string, id: string, input: WorkspaceHolidayInput, request: RequestContext) {
    this.validateHoliday(input);
    return this.persistence.updateHoliday(workspaceId, id, { date: input.date, name: input.name.trim() }, this.audit(actor, request));
  }

  setHolidayActive(actor: ActorContext, workspaceId: string, id: string, active: boolean, request: RequestContext) {
    return this.persistence.setHolidayActive(workspaceId, id, active, this.audit(actor, request));
  }

  dailyNeeds(workspaceId: string, from: string, to: string) {
    const start = parseLocalDate(from);
    const end = parseLocalDate(to);
    if (start > end) throw new BadRequestException('SHIFT_PLAN_DATE_RANGE_INVALID');
    if ((end - start) / DAY_MS > 92) throw new BadRequestException('SHIFT_PLAN_RANGE_TOO_LONG');
    return this.persistence.listDailyNeeds(workspaceId, from, to);
  }

  private validateShiftTypeInput(input: ShiftTypeInput): void {
    try { validateShiftType(input); }
    catch (error) { throw new BadRequestException((error as Error).message); }
    if (!/^[A-Z0-9][A-Z0-9_-]{1,23}$/.test(input.code.trim().toUpperCase()) || input.name.trim().length < 2) {
      throw new BadRequestException('SHIFT_TYPE_FIELDS_INVALID');
    }
    if (input.period !== 'DAY' && input.period !== 'NIGHT') throw new BadRequestException('SHIFT_PERIOD_INVALID');
  }

  private validateNeedRuleInput(input: ShiftNeedRuleInput): void {
    try { validateNeedRule(input); }
    catch (error) { throw new BadRequestException((error as Error).message); }
  }

  private validateHoliday(input: WorkspaceHolidayInput): void {
    parseLocalDate(input.date);
    if (input.name.trim().length < 2 || input.name.trim().length > 100) throw new BadRequestException('WORKSPACE_HOLIDAY_NAME_INVALID');
  }

  private normalizeShiftType(input: ShiftTypeInput): ShiftTypeInput {
    return { ...input, code: input.code.trim().toUpperCase(), name: input.name.trim() };
  }

  private normalizeNeedRule(input: ShiftNeedRuleInput): ShiftNeedRuleInput {
    return { ...input, ...(input.requiredSkillCode ? { requiredSkillCode: normalizeSkillLabel(input.requiredSkillCode) } : {}) };
  }

  private audit(actor: ActorContext, request: RequestContext) {
    return { actorId: actor.userId, correlationId: request.correlationId, requestId: request.requestId, eventId: randomUUID() };
  }
}

function parseLocalDate(value: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new BadRequestException('SHIFT_PLAN_DATE_INVALID');
  const date = new Date(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) throw new BadRequestException('SHIFT_PLAN_DATE_INVALID');
  return date.getTime();
}
