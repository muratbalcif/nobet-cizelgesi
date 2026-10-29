import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, ScheduleRevisionStatus as PrismaRevisionStatus, ScheduleStatus as PrismaScheduleStatus } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../../shared/database/prisma.service';
import { AUDIT_OUTBOX_WRITER, AuditOutboxWriter } from '../../audit/application/audit-outbox.port';
import {
  assertDraftRevisionForUpdate,
  forkPublishedRevision,
  ScheduleRevisionState,
  transitionRevision,
} from '../domain/schedule-aggregate';
import { ScheduleRevisionStatus } from '../domain/schedule-status';
import {
  CreateScheduleInput,
  ScheduleRevisionAuditContext,
  ScheduleRevisionPatch,
  ScheduleRevisionPersistence,
} from '../application/schedule-revision-persistence.port';

const revisionInclude = {
  shifts: {
    include: { assignments: true },
    orderBy: { startsAt: 'asc' as const },
  },
};

@Injectable()
export class PrismaScheduleRevisionPersistence implements ScheduleRevisionPersistence {
  constructor(
    private readonly db: PrismaService,
    @Inject(AUDIT_OUTBOX_WRITER) private readonly auditOutbox: AuditOutboxWriter,
  ) {}

  async createSchedule(organizationId: string, input: CreateScheduleInput, audit: ScheduleRevisionAuditContext) {
    return this.db.$transaction(async (tx) => {
      await this.lockWorkspace(tx, organizationId);
      const department = await tx.department.findFirst({ where: { id: input.departmentId, organizationId }, select: { id: true } });
      if (!department) throw new NotFoundException('DEPARTMENT_NOT_FOUND');
      const schedule = await tx.schedule.create({
        data: {
          organizationId,
          departmentId: department.id,
          name: input.name,
          startDate: date(input.startDate),
          endDate: date(input.endDate),
          revisions: {
            create: {
              revisionNumber: 1,
              status: 'DRAFT',
              version: 1,
              startDate: date(input.startDate),
              endDate: date(input.endDate),
            },
          },
        },
        include: { revisions: { include: revisionInclude } },
      });
      await this.appendAudit(tx, audit, organizationId, schedule.id, 'schedule.created', 'Schedule', { departmentId: department.id });
      return schedule;
    }, { maxWait: 5_000, timeout: 15_000 });
  }

  async getSchedule(organizationId: string, scheduleId: string) {
    const schedule = await this.db.schedule.findFirst({
      where: { id: scheduleId, organizationId },
      include: {
        currentPublishedRevision: { include: revisionInclude },
        revisions: { include: revisionInclude, orderBy: { revisionNumber: 'desc' } },
      },
    });
    if (!schedule) throw new NotFoundException('SCHEDULE_NOT_FOUND');
    return schedule;
  }

  async listRevisions(organizationId: string, scheduleId: string, page: number, pageSize: number) {
    const schedule = await this.db.schedule.findFirst({ where: { id: scheduleId, organizationId }, select: { id: true } });
    if (!schedule) throw new NotFoundException('SCHEDULE_NOT_FOUND');
    const where = { organizationId, scheduleId };
    const [totalItems, items] = await Promise.all([
      this.db.scheduleRevision.count({ where }),
      this.db.scheduleRevision.findMany({
        where,
        orderBy: { revisionNumber: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: {
          id: true, organizationId: true, scheduleId: true, revisionNumber: true, parentRevisionId: true,
          status: true, version: true, startDate: true, endDate: true, rulesetVersionId: true, createdAt: true, publishedAt: true,
        },
      }),
    ]);
    return {
      items,
      pagination: { page, pageSize, totalItems, totalPages: Math.ceil(totalItems / pageSize) },
    };
  }

  async forkPublishedRevision(organizationId: string, scheduleId: string, sourceRevisionId: string, expectedVersion: number, audit: ScheduleRevisionAuditContext) {
    try {
      return await this.db.$transaction(async (tx) => {
        await this.lockSchedule(tx, organizationId, scheduleId);
        const schedule = await tx.schedule.findFirst({ where: { id: scheduleId, organizationId } });
        if (!schedule) throw new NotFoundException('SCHEDULE_NOT_FOUND');
        const source = await tx.scheduleRevision.findFirst({
          where: { id: sourceRevisionId, scheduleId, organizationId },
          include: revisionInclude,
        });
        if (!source) throw new NotFoundException('SCHEDULE_REVISION_NOT_FOUND');
        if (schedule.currentPublishedRevisionId !== source.id) throw new ConflictException('SCHEDULE_REVISION_SOURCE_STALE');
        const latestRevision = await tx.scheduleRevision.findFirst({ where: { scheduleId, organizationId }, orderBy: { revisionNumber: 'desc' }, select: { revisionNumber: true } });
        const revisionNumber = (latestRevision?.revisionNumber ?? 0) + 1;
        const draft = forkPublishedRevision(this.toState(source), expectedVersion, randomUUID(), revisionNumber);
        const created = await tx.scheduleRevision.create({
          data: {
            id: draft.id,
            organizationId,
            scheduleId,
            revisionNumber: draft.revisionNumber,
            status: 'DRAFT',
            version: 1,
            startDate: date(draft.startDate),
            endDate: date(draft.endDate),
            parentRevisionId: source.id,
            rulesetVersionId: source.rulesetVersionId,
          },
        });
        const newShiftIds = new Map<string, string>();
        for (const shift of source.shifts) newShiftIds.set(shift.id, randomUUID());
        if (source.shifts.length) {
          await tx.shiftInstance.createMany({
            data: source.shifts.map((shift) => ({
              id: newShiftIds.get(shift.id)!,
              organizationId,
              scheduleId,
              revisionId: created.id,
              shiftTypeId: shift.shiftTypeId,
              startsAt: shift.startsAt,
              endsAt: shift.endsAt,
              requiredCount: shift.requiredCount,
              requiredSkillCode: shift.requiredSkillCode,
            })),
          });
        }
        const assignments = source.shifts.flatMap((shift) => shift.assignments.map((assignment) => ({
          organizationId,
          revisionId: created.id,
          shiftId: newShiftIds.get(shift.id)!,
          employeeId: assignment.employeeId,
          source: assignment.source,
        })));
        if (assignments.length) await tx.assignment.createMany({ data: assignments });
        await tx.schedule.update({ where: { id_organizationId: { id: scheduleId, organizationId } }, data: { version: { increment: 1 } } });
        await this.appendAudit(tx, audit, organizationId, created.id, 'schedule.revision.forked', 'ScheduleRevision', {
          parentRevisionId: source.id,
          revisionNumber: String(created.revisionNumber),
        });
        return tx.scheduleRevision.findUniqueOrThrow({ where: { id: created.id }, include: revisionInclude });
      }, { maxWait: 5_000, timeout: 15_000 });
    } catch (error) {
      this.mapDomainError(error);
    }
  }

  async updateDraftRevision(organizationId: string, scheduleId: string, revisionId: string, expectedVersion: number, patch: ScheduleRevisionPatch, audit: ScheduleRevisionAuditContext) {
    return this.db.$transaction(async (tx) => {
      await this.lockSchedule(tx, organizationId, scheduleId);
      const current = await tx.scheduleRevision.findFirst({ where: { id: revisionId, scheduleId, organizationId } });
      if (!current) throw new NotFoundException('SCHEDULE_REVISION_NOT_FOUND');
      try { assertDraftRevisionForUpdate(this.toState(current), expectedVersion); }
      catch (error) { this.mapDomainError(error); }
      const result = await tx.scheduleRevision.updateMany({
        where: { id: revisionId, scheduleId, organizationId, status: 'DRAFT', version: expectedVersion },
        data: { startDate: date(patch.startDate), endDate: date(patch.endDate), version: { increment: 1 } },
      });
      if (result.count !== 1) throw new ConflictException('SCHEDULE_REVISION_VERSION_CONFLICT');
      await tx.schedule.update({ where: { id_organizationId: { id: scheduleId, organizationId } }, data: { version: { increment: 1 } } });
      await this.appendAudit(tx, audit, organizationId, revisionId, 'schedule.revision.updated', 'ScheduleRevision', { changedFields: 'startDate,endDate' });
      return tx.scheduleRevision.findUniqueOrThrow({ where: { id: revisionId }, include: revisionInclude });
    }, { maxWait: 5_000, timeout: 15_000 });
  }

  async transitionRevision(organizationId: string, scheduleId: string, revisionId: string, expectedVersion: number, status: ScheduleRevisionStatus, audit: ScheduleRevisionAuditContext) {
    return this.db.$transaction(async (tx) => {
      await this.lockSchedule(tx, organizationId, scheduleId);
      const [schedule, current] = await Promise.all([
        tx.schedule.findFirst({ where: { id: scheduleId, organizationId } }),
        tx.scheduleRevision.findFirst({ where: { id: revisionId, scheduleId, organizationId } }),
      ]);
      if (!schedule) throw new NotFoundException('SCHEDULE_NOT_FOUND');
      if (!current) throw new NotFoundException('SCHEDULE_REVISION_NOT_FOUND');
      if (status === 'READY' || status === 'PUBLISHED') {
        const latestJob = await tx.generationJob.findFirst({ where: { organizationId, scheduleId, revisionId },
          orderBy: { createdAt: 'desc' }, select: { jobId: true, snapshotHash: true, result: true, status: true } });
        if (latestJob && (latestJob.status !== 'COMPLETED'
          || !hasIndependentValidation(latestJob.result, latestJob.jobId, organizationId, scheduleId, revisionId, latestJob.snapshotHash))) {
          throw new ConflictException('SCHEDULE_SOLVER_RESULT_NOT_VALIDATED');
        }
      }
      let next: ScheduleRevisionState;
      try { next = transitionRevision(this.toState(current), expectedVersion, status); }
      catch (error) { this.mapDomainError(error); }
      const result = await tx.scheduleRevision.updateMany({
        where: { id: revisionId, scheduleId, organizationId, status: current.status as PrismaRevisionStatus, version: expectedVersion },
        data: { status: status as PrismaRevisionStatus, version: { increment: 1 }, ...(status === 'PUBLISHED' ? { publishedAt: new Date() } : {}) },
      });
      if (result.count !== 1) throw new ConflictException('SCHEDULE_REVISION_VERSION_CONFLICT');
      await tx.schedule.update({
        where: { id_organizationId: { id: scheduleId, organizationId } },
        data: {
          version: { increment: 1 },
          ...(status === 'PUBLISHED' ? {
            status: 'PUBLISHED',
            currentPublishedRevisionId: revisionId,
            startDate: date(next.startDate),
            endDate: date(next.endDate),
          } : schedule.currentPublishedRevisionId ? {} : { status: status as PrismaScheduleStatus }),
        },
      });
      await this.appendAudit(tx, audit, organizationId, revisionId, `schedule.revision.${status.toLowerCase()}`, 'ScheduleRevision', {
        fromStatus: current.status,
        toStatus: status,
        version: String(next.version),
      });
      return tx.scheduleRevision.findUniqueOrThrow({ where: { id: revisionId }, include: revisionInclude });
    }, { maxWait: 5_000, timeout: 15_000 });
  }

  private toState(revision: {
    id: string; scheduleId: string; organizationId: string; revisionNumber: number;
    status: PrismaRevisionStatus; version: number; startDate: Date; endDate: Date;
  }): ScheduleRevisionState {
    return {
      id: revision.id,
      scheduleId: revision.scheduleId,
      organizationId: revision.organizationId,
      revisionNumber: revision.revisionNumber,
      status: revision.status,
      version: revision.version,
      startDate: isoDate(revision.startDate),
      endDate: isoDate(revision.endDate),
    };
  }

  private async lockWorkspace(tx: Prisma.TransactionClient, organizationId: string): Promise<void> {
    await tx.$queryRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${organizationId}, 0)) IS NULL AS locked`);
  }

  private async lockSchedule(tx: Prisma.TransactionClient, organizationId: string, scheduleId: string): Promise<void> {
    const key = `${organizationId}:${scheduleId}`;
    await tx.$queryRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0)) IS NULL AS locked`);
  }

  private async appendAudit(
    tx: Prisma.TransactionClient,
    audit: ScheduleRevisionAuditContext,
    organizationId: string,
    aggregateId: string,
    action: string,
    aggregateType: 'Schedule' | 'ScheduleRevision',
    payload: Readonly<Record<string, string>>,
  ): Promise<void> {
    await this.auditOutbox.append(tx, {
      eventId: audit.eventId,
      actorId: audit.actorId,
      organizationId,
      action,
      eventType: action,
      aggregateType,
      aggregateId,
      correlationId: audit.correlationId,
      requestId: audit.requestId,
      payload,
    });
  }

  private mapDomainError(error: unknown): never {
    if (error instanceof NotFoundException || error instanceof ConflictException || error instanceof BadRequestException) throw error;
    if (error instanceof Error) {
      if (error.message === 'SCHEDULE_REVISION_VERSION_CONFLICT' || error.message === 'SCHEDULE_REVISION_IMMUTABLE'
        || error.message === 'SCHEDULE_REVISION_SOURCE_NOT_PUBLISHED' || error.message === 'SCHEDULE_REVISION_SOURCE_STALE') {
        throw new ConflictException(error.message);
      }
      if (error.message === 'SCHEDULE_REVISION_NUMBER_INVALID' || error.message === 'INVALID_REVISION_TRANSITION') {
        throw new ConflictException(error.message);
      }
    }
    throw error;
  }
}

function date(value: string): Date {
  return new Date(`${value}T00:00:00.000Z`);
}

function isoDate(value: Date): string {
  return value.toISOString().slice(0, 10);
}

function hasIndependentValidation(value: Prisma.JsonValue | null, jobId: string, tenantId: string, scheduleId: string, revisionId: string, snapshotHash: string): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const result = value as Prisma.JsonObject;
  const attestation = result.independentValidation;
  if (!attestation || typeof attestation !== 'object' || Array.isArray(attestation)) return false;
  const proof = attestation as Prisma.JsonObject;
  return proof.valid === true && proof.validatorVersion === '1'
    && result.jobId === jobId && result.tenantId === tenantId && result.scheduleId === scheduleId
    && result.revisionId === revisionId && result.snapshotHash === snapshotHash;
}
