import { Inject, Injectable } from '@nestjs/common';
import { PrismaService } from '../../../shared/database/prisma.service';
import { AUDIT_OUTBOX_WRITER, AuditOutboxWriter } from '../../audit/application/audit-outbox.port';
import {
  WorkspaceListRecord,
  WorkspaceMembershipRecord,
  WorkspaceAuditContext,
  WorkspacePersistence,
  WorkspaceRecord,
} from '../application/workspace-persistence.port';

@Injectable()
export class PrismaWorkspacePersistence implements WorkspacePersistence {
  constructor(
    private readonly db: PrismaService,
    @Inject(AUDIT_OUTBOX_WRITER) private readonly auditOutbox: AuditOutboxWriter,
  ) {}

  createForOwner(userId: string, name: string, unitName: string, timezone: string, audit: WorkspaceAuditContext): Promise<WorkspaceRecord> {
    return this.db.$transaction(async (tx) => {
      const workspace = await tx.organization.create({
        data: { name, unitName, timezone },
        select: { id: true, name: true, unitName: true, timezone: true },
      });
      await tx.workspaceMembership.create({
        data: { organizationId: workspace.id, userId, role: 'OWNER' },
      });
      await this.auditOutbox.append(tx, {
        eventId: audit.eventId,
        actorId: audit.actorId,
        organizationId: workspace.id,
        action: 'workspace.created',
        eventType: 'tenancy.workspace.created',
        aggregateType: 'Workspace',
        aggregateId: workspace.id,
        correlationId: audit.correlationId,
        requestId: audit.requestId,
        payload: { workspaceId: workspace.id },
      });
      return workspace;
    });
  }

  async listForUser(userId: string): Promise<WorkspaceListRecord[]> {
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

  findInTenant(workspaceId: string, organizationId: string): Promise<WorkspaceRecord | null> {
    if (workspaceId !== organizationId) return Promise.resolve(null);
    return this.db.organization.findUnique({
      where: { id: workspaceId },
      select: { id: true, name: true, unitName: true, timezone: true },
    });
  }

  findMembership(userId: string, organizationId: string): Promise<WorkspaceMembershipRecord | null> {
    return this.db.workspaceMembership.findUnique({
      where: { userId_organizationId: { userId, organizationId } },
      select: { userId: true, organizationId: true, role: true, active: true },
    });
  }
}
