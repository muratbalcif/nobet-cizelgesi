import type { Prisma } from '@prisma/client';
import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../../shared/database/prisma.service';
import { AuditOutboxWriter, AUDIT_OUTBOX_WRITER } from '../../audit/application/audit-outbox.port';
import { ScheduleExportAudit, ScheduleExportSnapshot, ScheduleExportSnapshotQuery } from '../application/schedule-export.port';
import { localCalendarDate, solverProjectionVersionMatches, verifiedSolverAssignments } from '../domain/schedule-calendar';

@Injectable()
export class PrismaScheduleExportSnapshotQuery implements ScheduleExportSnapshotQuery {
  constructor(private readonly db: PrismaService) {}

  async load(workspaceId: string, scheduleId: string, revisionId: string, tx?: Prisma.TransactionClient): Promise<ScheduleExportSnapshot> {
    const client = tx ?? this.db;
    const schedule = await client.schedule.findFirst({
      where: { id: scheduleId, organizationId: workspaceId },
      select: {
        id: true, departmentId: true, name: true, startDate: true, endDate: true, department: { select: { name: true } },
        organization: { select: { id: true, name: true, unitName: true, timezone: true } },
        revisions: {
          where: { id: revisionId, organizationId: workspaceId }, take: 1,
          select: {
            id: true, revisionNumber: true, status: true, version: true, startDate: true, endDate: true,
            rulesetVersionId: true, createdAt: true, publishedAt: true,
            shifts: {
              orderBy: { startsAt: 'asc' },
              select: {
                id: true, startsAt: true, endsAt: true, requiredCount: true,
                shiftType: { select: { name: true, period: true } },
                assignments: { select: { employeeId: true, employee: { select: { fullName: true, profession: true, jobCategory: { select: { displayName: true } } } } } },
              },
            },
            generationJobs: { orderBy: { createdAt: 'desc' }, take: 1, select: { jobId: true, organizationId: true, scheduleId: true, revisionId: true, snapshotHash: true, status: true, sourceRevisionVersion: true, result: true } },
          },
        },
      },
    });
    const revision = schedule?.revisions[0];
    if (!schedule || !revision || schedule.organization.id !== workspaceId) throw new NotFoundException('SCHEDULE_REVISION_NOT_FOUND');

    const personnel = await client.employee.findMany({
      where: { organizationId: workspaceId, departmentId: schedule.departmentId, active: true },
      orderBy: { fullName: 'asc' },
      select: { id: true, fullName: true, profession: true, jobCategory: { select: { displayName: true } } },
    });

    const job = revision.generationJobs[0];
    const solver = job?.status === 'COMPLETED'
      && solverProjectionVersionMatches(job.sourceRevisionVersion, revision.version, revision.status)
      && revision.rulesetVersionId
      ? verifiedSolverAssignments(job.result, {
        jobId: job.jobId, tenantId: workspaceId, scheduleId, revisionId,
        snapshotHash: job.snapshotHash, rulesetVersionId: revision.rulesetVersionId,
      })
      : undefined;
    const employeeIds = [...new Set(solver?.assignments.map((assignment) => assignment.employeeId) ?? [])];
    const solverEmployees = employeeIds.length ? await client.employee.findMany({
      where: { organizationId: workspaceId, id: { in: employeeIds } },
      select: { id: true, fullName: true, profession: true, jobCategory: { select: { displayName: true } } },
    }) : [];
    const employeesById = new Map(solverEmployees.map((employee) => [employee.id, employee]));
    const from = localDayBoundary(dateOnly(revision.startDate), schedule.organization.timezone);
    const until = localDayBoundary(nextDate(dateOnly(revision.endDate)), schedule.organization.timezone);
    const temporary = await client.temporaryStaffingRequest.findMany({
      where: { organizationId: workspaceId, status: { not: 'CANCELLED' }, startsAt: { lt: until }, endsAt: { gte: from } },
      orderBy: [{ startsAt: 'asc' }, { createdAt: 'asc' }],
      select: { startsAt: true, endsAt: true, sourceUnitLabel: true, status: true, externalPerson: { select: { displayName: true } } },
    });

    const shifts = revision.shifts.map((shift) => {
      const generated = solver?.assignments.filter((assignment) => assignment.shiftId === shift.id).flatMap((assignment) => {
        const employee = employeesById.get(assignment.employeeId);
        return employee ? [{ employeeId: employee.id, fullName: employee.fullName, profession: professionLabel(employee) }] : [];
      });
      const assignments = generated ?? shift.assignments.map((assignment) => ({ employeeId: assignment.employeeId, fullName: assignment.employee.fullName, profession: professionLabel(assignment.employee) }));
      return {
        id: shift.id, startsAt: shift.startsAt.toISOString(), endsAt: shift.endsAt.toISOString(),
        localDate: localCalendarDate(shift.startsAt, schedule.organization.timezone),
        shiftName: shift.shiftType.name, period: shift.shiftType.period, requiredCount: shift.requiredCount,
        warningCodes: solver?.warningCodes ?? [], assignments,
      };
    });
    return {
      workspaceId, scheduleId, revisionId, revisionVersion: revision.version,
      workspace: { name: schedule.organization.name, unitName: schedule.organization.unitName, timezone: schedule.organization.timezone },
      schedule: { name: schedule.name, startDate: dateOnly(revision.startDate), endDate: dateOnly(revision.endDate), departmentName: schedule.department.name },
      personnel: personnel.map((employee) => ({ id: employee.id, fullName: employee.fullName, profession: professionLabel(employee) })),
      revision: {
        revisionNumber: revision.revisionNumber, status: revision.status, createdAt: revision.createdAt.toISOString(),
        publishedAt: revision.publishedAt?.toISOString() ?? null, rulesetVersionId: revision.rulesetVersionId,
        generationJobId: job?.jobId ?? null, snapshotHash: job?.snapshotHash ?? null,
      },
      shifts,
      temporaryStaffing: temporary.map((request) => ({
        displayName: request.externalPerson.displayName, sourceUnitLabel: request.sourceUnitLabel,
        startsAt: request.startsAt.toISOString(), endsAt: request.endsAt.toISOString(), status: request.status,
      })),
    };
  }
}

@Injectable()
export class PrismaScheduleExportAudit implements ScheduleExportAudit {
  constructor(private readonly db: PrismaService, @Inject(AUDIT_OUTBOX_WRITER) private readonly auditOutbox: AuditOutboxWriter) {}

  async record(input: Parameters<ScheduleExportAudit['record']>[0]): Promise<void> {
    const eventId = randomUUID();
    const eventType = `scheduling.schedule.${input.format}_exported`;
    await this.db.$transaction(async (tx) => this.auditOutbox.append(tx, {
      eventId, actorId: input.actorId, organizationId: input.workspaceId,
      action: eventType, eventType,
      aggregateType: 'ScheduleRevision', aggregateId: input.revisionId,
      correlationId: input.correlationId, requestId: input.requestId,
      payload: { format: input.format, revisionVersion: String(input.revisionVersion), fileSha256: input.fileSha256, fileBytes: input.fileBytes, publishedOnly: input.publishedOnly, ...(input.paper ? { paper: input.paper } : {}), ...(input.layout ? { layout: input.layout } : {}) },
    }));
  }
}

function dateOnly(date: Date): string { return date.toISOString().slice(0, 10); }

function professionLabel(employee: { profession: string | null; jobCategory: { displayName: string } | null }): string {
  return employee.jobCategory?.displayName ?? employee.profession ?? 'Belirtilmemiş';
}

function nextDate(date: string): string {
  const next = new Date(`${date}T00:00:00.000Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return next.toISOString().slice(0, 10);
}

function localDayBoundary(date: string, timeZone: string): Date {
  const [year, month, day] = date.split('-').map(Number);
  const target = Date.UTC(year, month - 1, day);
  let candidate = target;
  for (let attempt = 0; attempt < 3; attempt++) {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
    }).formatToParts(new Date(candidate));
    const get = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((part) => part.type === type)?.value);
    const represented = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
    const correction = represented - candidate;
    if (correction === 0) break;
    candidate = target - correction;
  }
  return new Date(candidate);
}
