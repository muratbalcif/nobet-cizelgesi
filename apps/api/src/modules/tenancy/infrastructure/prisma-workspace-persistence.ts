import { ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../shared/database/prisma.service';
import { effectivePlan, PLAN_ENTITLEMENTS } from '../../billing/domain/subscription-policy';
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

  listDepartments(organizationId: string) {
    return this.db.department.findMany({
      where: { organizationId }, select: { id: true, name: true }, orderBy: { name: 'asc' },
    });
  }

  createDepartment(organizationId: string, name: string, audit: WorkspaceAuditContext) {
    return this.db.$transaction(async tx => {
      const organization = await tx.organization.findUnique({ where: { id: organizationId }, select: { id: true } });
      if (!organization) throw new NotFoundException('WORKSPACE_NOT_FOUND');
      const existing = await tx.department.findUnique({ where: { organizationId_name: { organizationId, name } } });
      if (existing) throw new ConflictException('DEPARTMENT_ALREADY_EXISTS');
      const department = await tx.department.create({
        data: { organizationId, name }, select: { id: true, name: true },
      });
      await this.auditOutbox.append(tx, {
        eventId: audit.eventId, actorId: audit.actorId, organizationId,
        action: 'workspace.department.created', eventType: 'tenancy.department.created',
        aggregateType: 'Department', aggregateId: department.id,
        correlationId: audit.correlationId, requestId: audit.requestId,
        payload: { departmentId: department.id },
      });
      return department;
    });
  }

  listIndustryProfiles(): Promise<Array<{ code: string; displayName: string }>> {
    return this.db.industryProfile.findMany({
      where: { active: true },
      select: { code: true, displayName: true },
      orderBy: { displayName: 'asc' },
    });
  }

  createForOwner(userId: string, name: string, unitName: string, timezone: string, industryCode: string, audit: WorkspaceAuditContext): Promise<WorkspaceRecord> {
    return this.db.$transaction(async (tx) => {
      // MVP workspace cap is counted against the authenticated OWNER identity.
      // Serialize concurrent workspace creation for the same owner.
      await tx.$queryRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`billing-owner:${userId}`}, 0)) IS NULL AS locked`);
      const ownerships = await tx.workspaceMembership.findMany({
        where: { userId, role: 'OWNER', active: true },
        select: { organization: { select: { subscription: true } } },
      });
      const plans = ownerships.map(({ organization }) => effectivePlan(organization.subscription));
      if (plans.length && plans.every((plan) => plan === 'READ_ONLY')) {
        throw new ForbiddenException('BILLING_ACCOUNT_SUBSCRIPTION_READ_ONLY');
      }
      const allowances = plans.filter((plan) => plan !== 'READ_ONLY').map((plan) => PLAN_ENTITLEMENTS[plan].maxWorkspaces);
      const workspaceLimit = plans.length
        ? allowances.includes(null) ? null : Math.max(0, ...allowances.filter((value): value is number => value !== null))
        : PLAN_ENTITLEMENTS.TRIAL.maxWorkspaces;
      if (workspaceLimit !== null && ownerships.length >= workspaceLimit) {
        throw new ForbiddenException('BILLING_WORKSPACE_LIMIT_REACHED');
      }
      const profile = await tx.industryProfile.findUnique({
        where: { code: industryCode }, select: { id: true, active: true },
      });
      if (!profile?.active) throw new ForbiddenException('INDUSTRY_PROFILE_NOT_AVAILABLE');
      const workspace = await tx.organization.create({
        data: { name, unitName, timezone, industryProfileId: profile.id },
        select: { id: true, name: true, unitName: true, timezone: true },
      });
      if (industryCode === 'HEALTHCARE') {
        await tx.jobCategory.createMany({
          data: [
            { organizationId: workspace.id, code: 'DOCTOR', displayName: 'Doktor' },
            { organizationId: workspace.id, code: 'NURSE', displayName: 'Hemşire' },
            { organizationId: workspace.id, code: 'MIDWIFE', displayName: 'Ebe' },
            { organizationId: workspace.id, code: 'TECHNICIAN', displayName: 'Teknisyen' },
            { organizationId: workspace.id, code: 'OTHER', displayName: 'Diğer sağlık personeli' },
          ],
        });
      }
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
      return { ...workspace, industryCode };
    });
  }

  async listForUser(userId: string): Promise<WorkspaceListRecord[]> {
    const rows = await this.db.workspaceMembership.findMany({
      where: { userId, active: true },
      select: {
        role: true,
        organization: { select: { id: true, name: true, unitName: true, timezone: true, industryProfile: { select: { code: true } } } },
      },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map(({ role, organization }) => ({ id: organization.id, name: organization.name, unitName: organization.unitName, timezone: organization.timezone, industryCode: organization.industryProfile?.code ?? 'HEALTHCARE', role }));
  }

  async findInTenant(workspaceId: string, organizationId: string): Promise<WorkspaceRecord | null> {
    if (workspaceId !== organizationId) return Promise.resolve(null);
    const workspace = await this.db.organization.findUnique({
      where: { id: workspaceId },
      select: { id: true, name: true, unitName: true, timezone: true, industryProfile: { select: { code: true } } },
    });
    return workspace ? { id: workspace.id, name: workspace.name, unitName: workspace.unitName, timezone: workspace.timezone, industryCode: workspace.industryProfile?.code ?? 'HEALTHCARE' } : null;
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
      select: { id: true, name: true, unitName: true, timezone: true, industryProfile: { select: { code: true } } },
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
      workspace: { id: workspace.id, name: workspace.name, unitName: workspace.unitName, timezone: workspace.timezone, industryCode: workspace.industryProfile?.code ?? 'HEALTHCARE' },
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
