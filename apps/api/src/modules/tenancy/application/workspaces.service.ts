import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { ActorContext } from './actor-context';
import { WORKSPACE_PERSISTENCE, WorkspacePersistence } from './workspace-persistence.port';
import { RequestContext } from '../../../shared/http/request-context';
import { WorkspaceAccessService } from './workspace-access.service';
import { WorkspacePermission, WorkspaceRole } from '../domain/access-policy';

@Injectable()
export class WorkspacesService {
  constructor(
    @Inject(WORKSPACE_PERSISTENCE) private readonly workspaces: WorkspacePersistence,
    private readonly access: WorkspaceAccessService,
  ) {}

  async create(
    actor: ActorContext,
    values: { hospitalName?: unknown; organizationName?: unknown; industryCode?: unknown; unitName: unknown; timezone: unknown },
    request: RequestContext,
  ) {
    if (values.hospitalName !== undefined && values.organizationName !== undefined
      && values.hospitalName !== values.organizationName) {
      throw new BadRequestException('ORGANIZATION_NAME_CONFLICT');
    }
    const name = this.requireName(values.organizationName ?? values.hospitalName, 'ORGANIZATION_NAME_INVALID');
    const industryCode = values.industryCode === undefined ? 'HEALTHCARE' : this.requireIndustryCode(values.industryCode);
    const unitName = this.requireName(values.unitName, 'UNIT_NAME_INVALID');
    const timezone = values.timezone === undefined ? 'Europe/Istanbul' : this.requireTimezone(values.timezone);
    return this.workspaces.createForOwner(actor.userId, name, unitName, timezone, industryCode, {
      actorId: actor.userId,
      correlationId: request.correlationId,
      requestId: request.requestId,
      eventId: randomUUID(),
    });
  }

  departments(workspaceId: string) {
    return this.workspaces.listDepartments(workspaceId);
  }

  createDepartment(workspaceId: string, actor: ActorContext, name: string, request: RequestContext) {
    const clean = this.requireName(name, 'DEPARTMENT_NAME_INVALID');
    return this.workspaces.createDepartment(workspaceId, clean, {
      actorId: actor.userId, correlationId: request.correlationId,
      requestId: request.requestId, eventId: randomUUID(),
    });
  }

  async industries() {
    return this.workspaces.listIndustryProfiles();
  }

  async list(actor: ActorContext) {
    return this.workspaces.listForUser(actor.userId);
  }

  async detail(actor: ActorContext, workspaceId: string) {
    if (!actor.organizationId || !actor.role) throw new NotFoundException('WORKSPACE_NOT_FOUND');
    const organization = await this.workspaces.findInTenant(workspaceId, actor.organizationId);
    if (!organization) throw new NotFoundException('WORKSPACE_NOT_FOUND');
    return { ...organization, role: actor.role };
  }

  async dashboard(actor: ActorContext, workspaceId: string) {
    if (!actor.organizationId || actor.organizationId !== workspaceId) throw new NotFoundException('WORKSPACE_NOT_FOUND');
    const snapshot = await this.workspaces.getDashboardSnapshot(workspaceId, new Date());
    if (!snapshot) throw new NotFoundException('WORKSPACE_NOT_FOUND');
    return snapshot;
  }

  async assertPermission(userId: string, workspaceId: string, permission: WorkspacePermission): Promise<WorkspaceRole> {
    const actor = await this.access.authorize(userId, workspaceId, permission);
    if (!actor.role) throw new NotFoundException('WORKSPACE_NOT_FOUND');
    return actor.role;
  }

  private requireIndustryCode(value: unknown): string {
    if (typeof value !== 'string' || !/^[A-Z][A-Z0-9_]{1,63}$/u.test(value)) {
      throw new BadRequestException('INDUSTRY_CODE_INVALID');
    }
    return value;
  }

  private requireName(value: unknown, error: string): string {
    if (typeof value !== 'string' || value.trim().length < 2 || value.trim().length > 120) {
      throw new BadRequestException(error);
    }
    return value.trim();
  }

  private requireTimezone(value: unknown): string {
    if (typeof value !== 'string' || value.trim().length === 0 || value.trim().length > 100) {
      throw new BadRequestException('TIMEZONE_INVALID');
    }
    const timezone = value.trim();
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: timezone });
    } catch {
      throw new BadRequestException('TIMEZONE_INVALID');
    }
    return timezone;
  }
}
