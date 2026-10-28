import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../../shared/database/prisma.service';
import { IdentityService } from '../../identity/application/identity.service';
import { mayAccess, WorkspacePermission, WorkspaceRole } from '../domain/access-policy';

@Injectable()
export class WorkspacesService {
  constructor(private readonly db: PrismaService, private readonly identity: IdentityService) {}

  async create(authorization: string | undefined, body: unknown) {
    const userId = await this.identity.requireUser(authorization);
    if (typeof body !== 'object' || body === null || Array.isArray(body)) {
      throw new BadRequestException('INVALID_BODY');
    }
    const values = body as Record<string, unknown>;
    const hospitalName = this.requireName(values.hospitalName, 'HOSPITAL_NAME_INVALID');
    const unitName = this.requireName(values.unitName, 'UNIT_NAME_INVALID');
    return this.db.$transaction(async (tx) => {
      const workspace = await tx.organization.create({
        data: { name: hospitalName, unitName },
        select: { id: true, name: true, unitName: true, timezone: true },
      });
      await tx.workspaceMembership.create({
        data: { organizationId: workspace.id, userId, role: 'OWNER' },
      });
      await tx.auditEntry.create({
        data: { organizationId: workspace.id, actorUserId: userId,
          action: 'WORKSPACE_CREATED', resourceType: 'Workspace', resourceId: workspace.id },
      });
      await tx.outboxEvent.create({
        data: { organizationId: workspace.id, eventType: 'workspace.created.v1',
          aggregateId: workspace.id, payload: { workspaceId: workspace.id } },
      });
      return workspace;
    });
  }

  async list(authorization: string | undefined) {
    const userId = await this.identity.requireUser(authorization);
    const rows = await this.db.workspaceMembership.findMany({
      where: { userId, active: true },
      select: {
        role: true,
        organization: { select: { id: true, name: true, unitName: true, timezone: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map(({ role, organization }) => ({ ...organization, role }));
  }

  async detail(authorization: string | undefined, workspaceId: string) {
    const userId = await this.identity.requireUser(authorization);
    const role = await this.assertPermission(userId, workspaceId, 'schedule:read');
    const organization = await this.db.organization.findUnique({
      where: { id: workspaceId },
      select: { id: true, name: true, unitName: true, timezone: true },
    });
    if (!organization) throw new NotFoundException('WORKSPACE_NOT_FOUND');
    return { ...organization, role };
  }

  async assertPermission(userId: string, workspaceId: string, permission: WorkspacePermission): Promise<WorkspaceRole> {
    const membership = await this.db.workspaceMembership.findUnique({
      where: { userId_organizationId: { userId, organizationId: workspaceId } },
      select: { userId: true, organizationId: true, role: true, active: true },
    });
    if (!membership || !mayAccess({
      userId: membership.userId,
      workspaceId: membership.organizationId,
      role: membership.role,
      active: membership.active,
    }, workspaceId, permission)) {
      throw new ForbiddenException('WORKSPACE_ACCESS_DENIED');
    }
    return membership.role;
  }

  private requireName(value: unknown, error: string): string {
    if (typeof value !== 'string' || value.trim().length < 2 || value.trim().length > 120) {
      throw new BadRequestException(error);
    }
    return value.trim();
  }
}
