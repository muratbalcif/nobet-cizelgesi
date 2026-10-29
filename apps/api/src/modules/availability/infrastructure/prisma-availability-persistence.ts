import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { AvailabilityKind, Prisma } from '@prisma/client';
import { PrismaService } from '../../../shared/database/prisma.service';
import { AUDIT_OUTBOX_WRITER, AuditOutboxWriter } from '../../audit/application/audit-outbox.port';
import { AvailabilityRecord, assertLeaveDoesNotConflict, buildSolverAvailability } from '../domain/availability-policy';
import { AvailabilityAuditContext, AvailabilityInput, AvailabilityPersistence, LeaveRequestInput, PeriodFilter } from '../application/availability-persistence.port';

const employeeDetails = { select: { id: true, fullName: true } } as const;

@Injectable()
export class PrismaAvailabilityPersistence implements AvailabilityPersistence {
  constructor(
    private readonly db: PrismaService,
    @Inject(AUDIT_OUTBOX_WRITER) private readonly auditOutbox: AuditOutboxWriter,
  ) {}

  async listLeaves(organizationId: string, filter: PeriodFilter) {
    const rows = await this.db.leaveRequest.findMany({
      where: {
        organizationId,
        startsAt: { lt: filter.to },
        endsAt: { gt: filter.from },
        ...(filter.employeeId ? { employeeId: filter.employeeId } : {}),
        ...(filter.leaveStatus ? { status: filter.leaveStatus } : {}),
      },
      include: { employee: employeeDetails },
      orderBy: [{ startsAt: 'asc' }, { employeeId: 'asc' }],
    });
    return rows;
  }

  async createLeave(organizationId: string, input: LeaveRequestInput, audit: AvailabilityAuditContext) {
    return this.db.$transaction(async (tx) => {
      await this.lockWorkspace(tx, organizationId);
      await this.assertActiveEmployee(tx, organizationId, input.employeeId);
      const existing = await tx.leaveRequest.findMany({
        where: { organizationId, employeeId: input.employeeId, status: { not: 'REJECTED' }, startsAt: { lt: input.endsAt }, endsAt: { gt: input.startsAt } },
        select: { employeeId: true, startsAt: true, endsAt: true, status: true },
      });
      try { assertLeaveDoesNotConflict({ ...input, status: 'REQUESTED' }, existing as never); }
      catch { throw new ConflictException('LEAVE_PERIOD_CONFLICT'); }
      const row = await tx.leaveRequest.create({ data: { organizationId, ...input }, include: { employee: employeeDetails } });
      await this.appendAudit(tx, audit, organizationId, row.id, 'leave.requested', 'LeaveRequest', { employeeId: row.employeeId, leaveType: row.leaveType });
      return row;
    }, { maxWait: 5_000, timeout: 15_000 });
  }

  async decideLeave(organizationId: string, leaveRequestId: string, status: 'APPROVED' | 'REJECTED', audit: AvailabilityAuditContext) {
    return this.db.$transaction(async (tx) => {
      await this.lockWorkspace(tx, organizationId);
      const current = await tx.leaveRequest.findFirst({ where: { id: leaveRequestId, organizationId }, include: { employee: employeeDetails } });
      if (!current) throw new NotFoundException('LEAVE_REQUEST_NOT_FOUND');
      if (current.status !== 'REQUESTED') throw new ConflictException('LEAVE_REQUEST_ALREADY_DECIDED');
      if (status === 'APPROVED') {
        const existing = await tx.leaveRequest.findMany({
          where: { organizationId, employeeId: current.employeeId, id: { not: current.id }, status: { not: 'REJECTED' }, startsAt: { lt: current.endsAt }, endsAt: { gt: current.startsAt } },
          select: { employeeId: true, startsAt: true, endsAt: true, status: true },
        });
        try { assertLeaveDoesNotConflict({ employeeId: current.employeeId, startsAt: current.startsAt, endsAt: current.endsAt, status: 'APPROVED' }, existing as never); }
        catch { throw new ConflictException('LEAVE_PERIOD_CONFLICT'); }
      }
      const row = await tx.leaveRequest.update({
        where: { id: current.id },
        data: { status, decidedBy: audit.actorId, decidedAt: new Date() },
        include: { employee: employeeDetails },
      });
      await this.appendAudit(tx, audit, organizationId, row.id, `leave.${status.toLowerCase()}`, 'LeaveRequest', { employeeId: row.employeeId, status });
      return row;
    }, { maxWait: 5_000, timeout: 15_000 });
  }

  async listAvailability(organizationId: string, filter: PeriodFilter) {
    return this.db.availability.findMany({
      where: {
        organizationId,
        startsAt: { lt: filter.to },
        endsAt: { gt: filter.from },
        ...(filter.employeeId ? { employeeId: filter.employeeId } : {}),
        ...(filter.availabilityKind ? { kind: filter.availabilityKind } : {}),
      },
      include: { employee: employeeDetails },
      orderBy: [{ startsAt: 'asc' }, { employeeId: 'asc' }],
    });
  }

  async createAvailability(organizationId: string, input: AvailabilityInput, audit: AvailabilityAuditContext) {
    return this.db.$transaction(async (tx) => {
      await this.lockWorkspace(tx, organizationId);
      await this.assertActiveEmployee(tx, organizationId, input.employeeId);
      const overlapping = await tx.availability.findFirst({
        where: {
          organizationId,
          employeeId: input.employeeId,
          kind: input.kind as AvailabilityKind,
          startsAt: { lt: input.endsAt },
          endsAt: { gt: input.startsAt },
          ...(input.kind === 'PREFERENCE' ? { preferenceCode: input.preferenceCode } : {}),
        },
        select: { id: true },
      });
      if (overlapping) throw new ConflictException('AVAILABILITY_PERIOD_CONFLICT');
      const row = await tx.availability.create({ data: { organizationId, ...input }, include: { employee: employeeDetails } });
      await this.appendAudit(tx, audit, organizationId, row.id, `${input.kind.toLowerCase()}.created`, 'Availability', { employeeId: row.employeeId, kind: row.kind });
      return row;
    }, { maxWait: 5_000, timeout: 15_000 });
  }

  async deleteAvailability(organizationId: string, availabilityId: string, audit: AvailabilityAuditContext): Promise<void> {
    await this.db.$transaction(async (tx) => {
      await this.lockWorkspace(tx, organizationId);
      const row = await tx.availability.findFirst({ where: { id: availabilityId, organizationId }, select: { id: true, employeeId: true, kind: true } });
      if (!row) throw new NotFoundException('AVAILABILITY_NOT_FOUND');
      await tx.availability.delete({ where: { id: row.id } });
      await this.appendAudit(tx, audit, organizationId, row.id, 'deleted', 'Availability', { employeeId: row.employeeId, kind: row.kind });
    }, { maxWait: 5_000, timeout: 15_000 });
  }

  async solverInput(organizationId: string, from: Date, to: Date) {
    const employees = await this.db.employee.findMany({ where: { organizationId, active: true }, select: { id: true }, orderBy: { id: 'asc' } });
    const employeeIds = employees.map(({ id }) => id);
    if (!employeeIds.length) return { schemaVersion: '1.0', tenantId: organizationId, from, to, employees: [], approvedAbsences: [], unavailablePeriods: [], preferences: [] };
    const [leaves, availability] = await Promise.all([
      this.db.leaveRequest.findMany({ where: { organizationId, employeeId: { in: employeeIds }, status: 'APPROVED', startsAt: { lt: to }, endsAt: { gt: from } }, select: { employeeId: true, startsAt: true, endsAt: true, status: true } }),
      this.db.availability.findMany({ where: { organizationId, employeeId: { in: employeeIds }, startsAt: { lt: to }, endsAt: { gt: from } }, select: { employeeId: true, startsAt: true, endsAt: true, kind: true, preferenceCode: true, weight: true } }),
    ]);
    const projected = buildSolverAvailability(leaves, availability as AvailabilityRecord[]);
    return { schemaVersion: '1.0', tenantId: organizationId, from, to, employees: employeeIds.map((employeeId) => ({ employeeId })), ...projected };
  }

  private async assertActiveEmployee(tx: Prisma.TransactionClient, organizationId: string, employeeId: string): Promise<void> {
    const employee = await tx.employee.findFirst({ where: { id: employeeId, organizationId, active: true }, select: { id: true } });
    if (!employee) throw new NotFoundException('EMPLOYEE_NOT_FOUND');
  }

  private async lockWorkspace(tx: Prisma.TransactionClient, organizationId: string): Promise<void> {
    await tx.$queryRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${organizationId}, 0)) IS NULL AS locked`);
  }

  private async appendAudit(
    tx: Prisma.TransactionClient,
    audit: AvailabilityAuditContext,
    organizationId: string,
    aggregateId: string,
    action: string,
    aggregateType: 'LeaveRequest' | 'Availability',
    payload: Readonly<Record<string, string>>,
  ): Promise<void> {
    await this.auditOutbox.append(tx, {
      eventId: audit.eventId,
      actorId: audit.actorId,
      organizationId,
      action: `availability.${action}`,
      eventType: `availability.${action}`,
      aggregateType,
      aggregateId,
      correlationId: audit.correlationId,
      requestId: audit.requestId,
      payload,
    });
  }
}
