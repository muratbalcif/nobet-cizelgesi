import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { assertValidFte, normalizeSkillCodes, parseEmployeePage } from '../domain/employee-data';
import { EmployeeAuditContext, EmployeeInput, EmployeeListQuery, EmployeePatch, WORKFORCE_PERSISTENCE, WorkforcePersistence } from './workforce-persistence.port';
import { RequestContext } from '../../../shared/http/request-context';
import { ActorContext } from '../../tenancy/application/actor-context';

@Injectable()
export class WorkforceService {
  constructor(@Inject(WORKFORCE_PERSISTENCE) private readonly workforce: WorkforcePersistence) {}

  create(actor: ActorContext, workspaceId: string, input: EmployeeInput, request: RequestContext) {
    return this.workforce.create(workspaceId, this.normalize(input), this.audit(actor, request));
  }

  list(workspaceId: string, query: EmployeeListQuery) {
    try {
      return this.workforce.list(workspaceId, { ...query, skillCode: query.skillCode ? normalizeSkillCodes([query.skillCode])[0] : undefined, ...parseEmployeePage(query.page, query.pageSize) });
    } catch {
      throw new BadRequestException('EMPLOYEE_QUERY_INVALID');
    }
  }

  async find(workspaceId: string, employeeId: string) {
    const result = await this.workforce.find(workspaceId, employeeId);
    if (!result) throw new NotFoundException('EMPLOYEE_NOT_FOUND');
    return result;
  }

  update(actor: ActorContext, workspaceId: string, employeeId: string, patch: EmployeePatch, request: RequestContext) {
    if (!Object.keys(patch).length) throw new BadRequestException('EMPLOYEE_PATCH_EMPTY');
    return this.workforce.update(workspaceId, employeeId, this.normalizePatch(patch), this.audit(actor, request));
  }

  setActive(actor: ActorContext, workspaceId: string, employeeId: string, active: boolean, request: RequestContext) {
    return this.workforce.setActive(workspaceId, employeeId, active, this.audit(actor, request));
  }

  private normalize(input: EmployeeInput): EmployeeInput {
    const fte = input.fte ?? 1;
    try {
      assertValidFte(fte);
      return { ...input, fullName: this.normalizeName(input.fullName), skills: normalizeSkillCodes(input.skills ?? []), fte };
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
      throw new BadRequestException('EMPLOYEE_DATA_INVALID');
    }
  }

  private normalizeName(value: string): string {
    const name = value.trim();
    if (name.length < 2 || name.length > 120) throw new BadRequestException('EMPLOYEE_NAME_INVALID');
    return name;
  }

  private normalizePatch(patch: EmployeePatch): EmployeePatch {
    const normalized = { ...patch };
    try {
      if (normalized.fullName !== undefined) normalized.fullName = this.normalizeName(normalized.fullName);
      if (normalized.skills !== undefined) normalized.skills = normalizeSkillCodes(normalized.skills);
      if (normalized.fte !== undefined) assertValidFte(normalized.fte);
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
      throw new BadRequestException('EMPLOYEE_DATA_INVALID');
    }
    return normalized;
  }

  private audit(actor: ActorContext, request: RequestContext): EmployeeAuditContext {
    return { actorId: actor.userId, correlationId: request.correlationId, requestId: request.requestId, eventId: randomUUID() };
  }
}
