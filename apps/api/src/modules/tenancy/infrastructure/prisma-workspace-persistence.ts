import { Inject, Injectable } from '@nestjs/common';
import { PrismaService } from '../../../shared/database/prisma.service';
import { AUDIT_OUTBOX_WRITER, AuditOutboxWriter } from '../../audit/application/audit-outbox.port';
import {
  WorkspaceListRecord,
  WorkspaceMembershipRecord,
  WorkspaceAuditContext,
  WorkspacePersistence,
  WorkspaceRecord,
  WorkspaceDashboardSnapshot,
} from '../application/workspace-persistence.port';
import { missingDashboardDefinitions } from '../domain/missing-dashboard-definitions';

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
      const defaultDepartment = await tx.department.create({
        data: { organizationId: workspace.id, name: workspace.unitName },
        select: { id: true },
      });
      // New tenant trial is explicit, versioned and created in the same transaction.
      // Old tenant subscriptions are intentionally not backfilled by this migration.
      const trialStart = new Date();
      const trialEnd = new Date(trialStart.getTime() + 14 * 24 * 60 * 60 * 1000);
      await tx.workspaceSubscription.create({
        data: { organizationId: workspace.id, planCode: 'TRIAL', status: 'TRIALING',
          trialEndsAt: trialEnd, periodStartsAt: trialStart, periodEndsAt: trialEnd },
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
        payload: { workspaceId: workspace.id, defaultDepartmentId: defaultDepartment.id },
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

  async getDashboardSnapshot(organizationId: string, now: Date): Promise<WorkspaceDashboardSnapshot | null> {
    const workspace = await this.db.organization.findUnique({
      where: { id: organizationId },
      select: { id: true, name: true, unitName: true, timezone: true },
    });
    if (!workspace) return null;

    const upcomingWindowEnd = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
    const [total, active, onLeave, upcomingCount, upcomingItems, departments, employees, shiftTypes, rules] = await Promise.all([
      this.db.employee.count({ where: { organizationId } }),
      this.db.employee.count({ where: { organizationId, active: true } }),
      this.db.employee.count({
        where: {
          organizationId,
          active: true,
          leaves: { some: { organizationId, status: 'APPROVED', startsAt: { lte: now }, endsAt: { gte: now } } },
        },
      }),
      this.db.shiftInstance.count({
        where: {
          organizationId,
          startsAt: { gte: now, lt: upcomingWindowEnd },
          schedule: { organizationId, status: { in: ['READY', 'PUBLISHED'] } },
        },
      }),
      this.db.shiftInstance.findMany({
        where: {
          organizationId,
          startsAt: { gte: now, lt: upcomingWindowEnd },
          schedule: { organizationId, status: { in: ['READY', 'PUBLISHED'] } },
        },
        select: {
          id: true,
          startsAt: true,
          endsAt: true,
          requiredCount: true,
          shiftType: { select: { name: true } },
          schedule: { select: { name: true } },
          assignments: { where: { organizationId }, select: { id: true } },
        },
        orderBy: { startsAt: 'asc' },
        take: 5,
      }),
      this.db.department.count({ where: { organizationId } }),
      this.db.employee.count({ where: { organizationId } }),
      this.db.shiftType.count({ where: { organizationId } }),
      this.db.ruleSetVersion.count({ where: { organizationId } }),
    ]);

    return {
      workspace,
      personnel: { total, active, onLeave },
      upcomingShifts: {
        count: upcomingCount,
        items: upcomingItems.map((shift) => ({
          id: shift.id,
          startsAt: shift.startsAt,
          endsAt: shift.endsAt,
          shiftName: shift.shiftType.name,
          scheduleName: shift.schedule.name,
          requiredCount: shift.requiredCount,
          assignedCount: shift.assignments.length,
        })),
      },
      missingDefinitions: missingDashboardDefinitions({ departments, employees, shiftTypes, rules }),
    };
  }
}
