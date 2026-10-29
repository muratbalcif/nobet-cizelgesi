import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, ScheduleRevisionStatus as PrismaRevisionStatus, ScheduleStatus as PrismaScheduleStatus } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../../shared/database/prisma.service';
import { normalizeSkillLabel } from '../../../shared/domain/skill-label';
import { AUDIT_OUTBOX_WRITER, AuditOutboxWriter } from '../../audit/application/audit-outbox.port';
import { verifyRuleSetVersion } from '../../policies/domain/rule-set-policy';
import {
  assertDraftRevisionForUpdate,
  forkPublishedRevision,
  ScheduleRevisionState,
  transitionRevision,
} from '../domain/schedule-aggregate';
import { assertMinimumRest, assertNoOverlappingDuty } from '../domain/assignment-policy';
import { ShiftInterval } from '../domain/shift-interval';
import { verifiedSolverAssignments } from '../domain/schedule-calendar';
import { ScheduleRevisionStatus } from '../domain/schedule-status';
import { ScheduleAssignmentCommand } from '../domain/schedule-assignment';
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
        const solver = await this.currentSolverProjection(tx, organizationId, scheduleId, source);
        this.assertNoUnverifiedExternalWarning(solver);
        const sourceAssignments = solver?.assignments ?? source.shifts.flatMap((shift) => shift.assignments.map((assignment) => ({ shiftId: shift.id, employeeId: assignment.employeeId })));
        await this.assertSolverAssignmentsBelongToRevision(tx, organizationId, source.shifts, sourceAssignments, solver !== undefined);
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
        const assignments = sourceAssignments.map((assignment) => ({
          organizationId,
          revisionId: created.id,
          shiftId: newShiftIds.get(assignment.shiftId)!,
          employeeId: assignment.employeeId,
          source: solver ? 'GENERATED' as const : source.shifts.find((shift) => shift.id === assignment.shiftId)!.assignments.find(({ employeeId }) => employeeId === assignment.employeeId)?.source ?? 'GENERATED' as const,
        }));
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

  async changeAssignments(organizationId: string, scheduleId: string, revisionId: string, command: ScheduleAssignmentCommand, audit: ScheduleRevisionAuditContext) {
    try {
      return await this.db.$transaction(async (tx) => {
        await this.lockSchedule(tx, organizationId, scheduleId);
        const schedule = await tx.schedule.findFirst({ where: { id: scheduleId, organizationId }, select: { id: true } });
        if (!schedule) throw new NotFoundException('SCHEDULE_NOT_FOUND');
        const revision = await tx.scheduleRevision.findFirst({
          where: { id: revisionId, scheduleId, organizationId },
          include: revisionInclude,
        });
        if (!revision) throw new NotFoundException('SCHEDULE_REVISION_NOT_FOUND');
        if (!Number.isSafeInteger(command.expectedVersion) || command.expectedVersion < 1 || revision.version !== command.expectedVersion) {
          throw new ConflictException('SCHEDULE_REVISION_VERSION_CONFLICT');
        }
        if (revision.status === 'PUBLISHED' || revision.status === 'ARCHIVED' || revision.status === 'GENERATING') {
          throw new ConflictException('SCHEDULE_REVISION_IMMUTABLE');
        }

        const solver = await this.currentSolverProjection(tx, organizationId, scheduleId, revision);
        this.assertNoUnverifiedExternalWarning(solver);
        const baseAssignments = solver?.assignments ?? revision.shifts.flatMap((shift) => shift.assignments.map((assignment) => ({
          shiftId: shift.id, employeeId: assignment.employeeId, source: assignment.source,
        })));
        await this.assertSolverAssignmentsBelongToRevision(tx, organizationId, revision.shifts, baseAssignments, solver !== undefined);

        const shifts = new Map(revision.shifts.map((shift) => [shift.id, shift]));
        const shift = shifts.get(command.shiftId);
        if (!shift) throw new NotFoundException('SHIFT_NOT_FOUND');
        const assignments = baseAssignments.map((assignment) => ({ ...assignment, source: 'source' in assignment ? assignment.source : 'GENERATED' as const }));
        if (command.operation === 'SWAP' || command.operation === 'MOVE') {
          const firstIndex = assignments.findIndex((assignment) => assignment.shiftId === shift.id && assignment.employeeId === command.employeeId);
          const sourceEmployeeId = command.operation === 'SWAP' ? command.replacementEmployeeId : command.employeeId;
          const secondIndex = assignments.findIndex((assignment) => assignment.shiftId === command.sourceAssignmentShiftId && assignment.employeeId === sourceEmployeeId);
          const secondShift = shifts.get(command.sourceAssignmentShiftId!);
          if (!secondShift) throw new ConflictException('SCHEDULE_ASSIGNMENT_NOT_FOUND');
          if (secondShift.id === shift.id) throw new ConflictException('SCHEDULE_ASSIGNMENT_SWAP_TARGET_INVALID');
          if (command.operation === 'SWAP' ? firstIndex < 0 || secondIndex < 0 : firstIndex >= 0 || secondIndex < 0) {
            throw new ConflictException('SCHEDULE_ASSIGNMENT_NOT_FOUND');
          }
          if (command.operation === 'MOVE' && (assignments.some((assignment) => assignment.shiftId === shift.id && assignment.employeeId === command.employeeId)
            || assignments.filter((assignment) => assignment.shiftId === shift.id).length >= shift.requiredCount)) {
            throw new ConflictException(assignments.some((assignment) => assignment.shiftId === shift.id && assignment.employeeId === command.employeeId)
              ? 'SCHEDULE_ASSIGNMENT_DUPLICATE' : 'SCHEDULE_ASSIGNMENT_CAPACITY_EXCEEDED');
          }
          const remainingAssignments = assignments.filter((_assignment, index) => index !== firstIndex && index !== secondIndex);
          const minimumRestMinutes = await this.minimumRestMinutes(tx, organizationId, revision.rulesetVersionId);
          if (command.operation === 'SWAP') {
            await this.assertEmployeeCanTakeShift(tx, organizationId, command.employeeId, secondShift, remainingAssignments, shifts, scheduleId, minimumRestMinutes);
            await this.assertEmployeeCanTakeShift(tx, organizationId, command.replacementEmployeeId!, shift, remainingAssignments, shifts, scheduleId, minimumRestMinutes);
          } else {
            await this.assertEmployeeCanTakeShift(tx, organizationId, command.employeeId, shift, remainingAssignments, shifts, scheduleId, minimumRestMinutes);
          }

          if (solver) {
            await tx.assignment.deleteMany({ where: { organizationId, revisionId } });
            if (baseAssignments.length) await tx.assignment.createMany({
              data: baseAssignments.map((assignment) => ({ organizationId, revisionId, shiftId: assignment.shiftId, employeeId: assignment.employeeId, source: 'GENERATED' })),
            });
          }
          if (command.operation === 'SWAP') {
            const firstDeleted = await tx.assignment.deleteMany({ where: { organizationId, revisionId, shiftId: shift.id, employeeId: command.employeeId } });
            const secondDeleted = await tx.assignment.deleteMany({ where: { organizationId, revisionId, shiftId: secondShift.id, employeeId: command.replacementEmployeeId } });
            if (firstDeleted.count !== 1 || secondDeleted.count !== 1) throw new ConflictException('SCHEDULE_ASSIGNMENT_NOT_FOUND');
            await tx.assignment.createMany({ data: [
              { organizationId, revisionId, shiftId: shift.id, employeeId: command.replacementEmployeeId!, source: 'SWAP' },
              { organizationId, revisionId, shiftId: secondShift.id, employeeId: command.employeeId, source: 'SWAP' },
            ] });
          } else {
            const deleted = await tx.assignment.deleteMany({ where: { organizationId, revisionId, shiftId: secondShift.id, employeeId: command.employeeId } });
            if (deleted.count !== 1) throw new ConflictException('SCHEDULE_ASSIGNMENT_NOT_FOUND');
            await tx.assignment.create({ data: { organizationId, revisionId, shiftId: shift.id, employeeId: command.employeeId, source: 'MANUAL' } });
          }
          const changed = await tx.scheduleRevision.updateMany({
            where: { id: revisionId, scheduleId, organizationId, status: revision.status, version: command.expectedVersion },
            data: { status: 'DRAFT', version: { increment: 1 } },
          });
          if (changed.count !== 1) throw new ConflictException('SCHEDULE_REVISION_VERSION_CONFLICT');
          await tx.schedule.update({ where: { id_organizationId: { id: scheduleId, organizationId } }, data: { version: { increment: 1 } } });
          await this.appendAudit(tx, audit, organizationId, revisionId,
            command.operation === 'SWAP' ? 'schedule.assignment.swapped' : 'schedule.assignment.moved', 'ScheduleRevision', {
              shiftId: shift.id, employeeId: command.employeeId,
              ...(command.operation === 'SWAP' ? { replacementEmployeeId: command.replacementEmployeeId! } : {}),
              sourceShiftId: secondShift.id,
            });
          return tx.scheduleRevision.findUniqueOrThrow({ where: { id: revisionId }, include: revisionInclude });
        }
        const oldIndex = assignments.findIndex((assignment) => assignment.shiftId === shift.id && assignment.employeeId === command.employeeId);
        let incomingEmployeeId: string | undefined;

        if (command.operation === 'REMOVE') {
          if (oldIndex < 0) throw new ConflictException('SCHEDULE_ASSIGNMENT_NOT_FOUND');
          assignments.splice(oldIndex, 1);
        } else if (command.operation === 'REPLACE') {
          if (oldIndex < 0) throw new ConflictException('SCHEDULE_ASSIGNMENT_NOT_FOUND');
          if (assignments.some((assignment) => assignment.shiftId === shift.id && assignment.employeeId === command.replacementEmployeeId)) {
            throw new ConflictException('SCHEDULE_ASSIGNMENT_DUPLICATE');
          }
          assignments.splice(oldIndex, 1);
          incomingEmployeeId = command.replacementEmployeeId;
        } else {
          if (assignments.some((assignment) => assignment.shiftId === shift.id && assignment.employeeId === command.employeeId)) {
            throw new ConflictException('SCHEDULE_ASSIGNMENT_DUPLICATE');
          }
          if (assignments.filter((assignment) => assignment.shiftId === shift.id).length >= shift.requiredCount) {
            throw new ConflictException('SCHEDULE_ASSIGNMENT_CAPACITY_EXCEEDED');
          }
          incomingEmployeeId = command.employeeId;
        }

        if (incomingEmployeeId) {
          const employee = await tx.employee.findFirst({
            where: { id: incomingEmployeeId, organizationId, active: true },
            select: { id: true, skills: { select: { code: true } } },
          });
          if (!employee) throw new NotFoundException('EMPLOYEE_NOT_FOUND');
          if (shift.requiredSkillCode) {
            let requiredSkill: string;
            try { requiredSkill = normalizeSkillLabel(shift.requiredSkillCode); }
            catch { throw new ConflictException('SCHEDULE_SHIFT_QUALIFICATION_INVALID'); }
            const hasSkill = employee.skills.some(({ code }) => {
              try { return normalizeSkillLabel(code) === requiredSkill; } catch { return false; }
            });
            if (!hasSkill) throw new ConflictException('EMPLOYEE_SKILL_REQUIRED');
          }

          const leave = await tx.leaveRequest.findFirst({ where: {
            organizationId, employeeId: incomingEmployeeId, status: 'APPROVED',
            startsAt: { lt: shift.endsAt }, endsAt: { gt: shift.startsAt },
          }, select: { id: true } });
          if (leave) throw new ConflictException('EMPLOYEE_APPROVED_LEAVE');

          const minimumRestMinutes = await this.minimumRestMinutes(tx, organizationId, revision.rulesetVersionId);
          const candidate = { employeeId: incomingEmployeeId, interval: new ShiftInterval(shift.startsAt, shift.endsAt) };
          const revisionDuties = assignments.filter((assignment) => assignment.employeeId === incomingEmployeeId).flatMap((assignment) => {
            const otherShift = shifts.get(assignment.shiftId);
            return otherShift ? [{ employeeId: incomingEmployeeId, interval: new ShiftInterval(otherShift.startsAt, otherShift.endsAt) }] : [];
          });
          const margin = minimumRestMinutes * 60_000;
          const publishedRows = await tx.assignment.findMany({
            where: {
              organizationId,
              employeeId: incomingEmployeeId,
              revision: { organizationId, scheduleId: { not: scheduleId }, status: 'PUBLISHED' },
              shift: {
                startsAt: { lt: new Date(shift.endsAt.getTime() + margin) },
                endsAt: { gt: new Date(shift.startsAt.getTime() - margin) },
              },
            },
            select: { shift: { select: { startsAt: true, endsAt: true } } },
          });
          const publishedDuties = publishedRows.map(({ shift: otherShift }) => ({
            employeeId: incomingEmployeeId!, interval: new ShiftInterval(otherShift.startsAt, otherShift.endsAt),
          }));
          const existingDuties = [...revisionDuties, ...publishedDuties];
          assertNoOverlappingDuty(candidate, existingDuties);
          assertMinimumRest(candidate, existingDuties, minimumRestMinutes);
          assignments.push({ shiftId: shift.id, employeeId: incomingEmployeeId, source: 'MANUAL' });
        }

        if (solver) {
          await tx.assignment.deleteMany({ where: { organizationId, revisionId } });
          if (baseAssignments.length) await tx.assignment.createMany({
            data: baseAssignments.map((assignment) => ({
              organizationId, revisionId, shiftId: assignment.shiftId, employeeId: assignment.employeeId, source: 'GENERATED',
            })),
          });
        }
        if (command.operation === 'REMOVE') {
          const deleted = await tx.assignment.deleteMany({ where: { organizationId, revisionId, shiftId: shift.id, employeeId: command.employeeId } });
          if (!deleted.count) throw new ConflictException('SCHEDULE_ASSIGNMENT_NOT_FOUND');
        }
        if (incomingEmployeeId) {
          if (command.operation === 'REPLACE') {
            const deleted = await tx.assignment.deleteMany({ where: { organizationId, revisionId, shiftId: shift.id, employeeId: command.employeeId } });
            if (!deleted.count) throw new ConflictException('SCHEDULE_ASSIGNMENT_NOT_FOUND');
          }
          await tx.assignment.create({ data: { organizationId, revisionId, shiftId: shift.id, employeeId: incomingEmployeeId, source: 'MANUAL' } });
        }

        const changed = await tx.scheduleRevision.updateMany({
          where: { id: revisionId, scheduleId, organizationId, status: revision.status, version: command.expectedVersion },
          data: { status: 'DRAFT', version: { increment: 1 } },
        });
        if (changed.count !== 1) throw new ConflictException('SCHEDULE_REVISION_VERSION_CONFLICT');
        await tx.schedule.update({ where: { id_organizationId: { id: scheduleId, organizationId } }, data: { version: { increment: 1 } } });

        const action = command.operation === 'ASSIGN' ? 'schedule.assignment.assigned'
          : command.operation === 'REMOVE' ? 'schedule.assignment.removed' : 'schedule.assignment.replaced';
        await this.appendAudit(tx, audit, organizationId, revisionId, action, 'ScheduleRevision', {
          operation: command.operation,
          shiftId: shift.id,
          employeeId: command.employeeId,
          ...(command.replacementEmployeeId ? { replacementEmployeeId: command.replacementEmployeeId } : {}),
        });
        return tx.scheduleRevision.findUniqueOrThrow({ where: { id: revisionId }, include: revisionInclude });
      }, { maxWait: 5_000, timeout: 15_000 });
    } catch (error) {
      this.mapDomainError(error);
    }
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

  private async currentSolverProjection(
    tx: Prisma.TransactionClient,
    organizationId: string,
    scheduleId: string,
    revision: { id: string; version: number; status: PrismaRevisionStatus; rulesetVersionId: string | null },
  ) {
    const latestJob = await tx.generationJob.findFirst({
      where: { organizationId, scheduleId, revisionId: revision.id },
      orderBy: { createdAt: 'desc' },
      select: { jobId: true, snapshotHash: true, sourceRevisionVersion: true, result: true, status: true },
    });
    if (!latestJob || latestJob.status !== 'COMPLETED' || !revision.rulesetVersionId) return undefined;
    const expectedVersionOffset = revision.status === 'GENERATING' ? 1 : revision.status === 'READY' ? 2 : revision.status === 'PUBLISHED' ? 3 : 0;
    if (expectedVersionOffset === 0 || latestJob.sourceRevisionVersion + expectedVersionOffset !== revision.version) return undefined;
    return verifiedSolverAssignments(latestJob.result, {
      jobId: latestJob.jobId,
      tenantId: organizationId,
      scheduleId,
      revisionId: revision.id,
      snapshotHash: latestJob.snapshotHash,
      rulesetVersionId: revision.rulesetVersionId,
    });
  }

  private assertNoUnverifiedExternalWarning(projection: ReturnType<typeof verifiedSolverAssignments>): void {
    if (projection?.warningCodes.includes('CROSS_UNIT_TEMPORARY_STAFFING_UNVERIFIED')) {
      throw new ConflictException('SCHEDULE_UNVERIFIED_EXTERNAL_EDIT_LOCKED');
    }
  }

  private async assertSolverAssignmentsBelongToRevision(
    tx: Prisma.TransactionClient,
    organizationId: string,
    shifts: readonly { id: string; requiredCount: number }[],
    assignments: readonly { shiftId: string; employeeId: string }[],
    verifiedSolverResult: boolean,
  ): Promise<void> {
    const shiftIds = new Set(shifts.map(({ id }) => id));
    if (assignments.some(({ shiftId }) => !shiftIds.has(shiftId))) {
      if (verifiedSolverResult) throw new ConflictException('SCHEDULE_SOLVER_RESULT_NOT_VALIDATED');
      throw new ConflictException('SCHEDULE_REVISION_ASSIGNMENT_INVALID');
    }
    const employeeIds = [...new Set(assignments.map(({ employeeId }) => employeeId))];
    if (employeeIds.length) {
      const employees = await tx.employee.findMany({ where: { organizationId, active: true, id: { in: employeeIds } }, select: { id: true } });
      if (employees.length !== employeeIds.length) {
        if (verifiedSolverResult) throw new ConflictException('SCHEDULE_SOLVER_RESULT_NOT_VALIDATED');
        throw new ConflictException('SCHEDULE_REVISION_ASSIGNMENT_INVALID');
      }
    }
    const counts = new Map<string, number>();
    for (const assignment of assignments) counts.set(assignment.shiftId, (counts.get(assignment.shiftId) ?? 0) + 1);
    if (shifts.some((shift) => (counts.get(shift.id) ?? 0) > shift.requiredCount)) {
      if (verifiedSolverResult) throw new ConflictException('SCHEDULE_SOLVER_RESULT_NOT_VALIDATED');
      throw new ConflictException('SCHEDULE_REVISION_ASSIGNMENT_INVALID');
    }
  }

  private async minimumRestMinutes(tx: Prisma.TransactionClient, organizationId: string, rulesetVersionId: string | null): Promise<number> {
    if (!rulesetVersionId) return 0;
    const version = await tx.ruleSetVersion.findFirst({ where: { id: rulesetVersionId, organizationId }, select: { schemaVersion: true, checksum: true, snapshot: true } });
    if (!version) throw new ConflictException('SCHEDULE_RULESET_INVALID');
    try {
      return verifyRuleSetVersion(version).snapshot.minimumRestMinutes;
    } catch {
      throw new ConflictException('SCHEDULE_RULESET_INVALID');
    }
  }

  private async assertEmployeeCanTakeShift(
    tx: Prisma.TransactionClient,
    organizationId: string,
    employeeId: string,
    shift: { id: string; startsAt: Date; endsAt: Date; requiredSkillCode: string | null },
    remainingAssignments: readonly { shiftId: string; employeeId: string }[],
    shifts: ReadonlyMap<string, { id: string; startsAt: Date; endsAt: Date; requiredSkillCode: string | null }>,
    scheduleId: string,
    minimumRestMinutes: number,
  ): Promise<void> {
    const employee = await tx.employee.findFirst({ where: { id: employeeId, organizationId, active: true }, select: { id: true, skills: { select: { code: true } } } });
    if (!employee) throw new NotFoundException('EMPLOYEE_NOT_FOUND');
    if (shift.requiredSkillCode) {
      let requiredSkill: string;
      try { requiredSkill = normalizeSkillLabel(shift.requiredSkillCode); } catch { throw new ConflictException('SCHEDULE_SHIFT_QUALIFICATION_INVALID'); }
      if (!employee.skills.some(({ code }) => { try { return normalizeSkillLabel(code) === requiredSkill; } catch { return false; } })) {
        throw new ConflictException('EMPLOYEE_SKILL_REQUIRED');
      }
    }
    const leave = await tx.leaveRequest.findFirst({ where: {
      organizationId, employeeId, status: 'APPROVED', startsAt: { lt: shift.endsAt }, endsAt: { gt: shift.startsAt },
    }, select: { id: true } });
    if (leave) throw new ConflictException('EMPLOYEE_APPROVED_LEAVE');
    const candidate = { employeeId, interval: new ShiftInterval(shift.startsAt, shift.endsAt) };
    const revisionDuties = remainingAssignments.filter((assignment) => assignment.employeeId === employeeId).flatMap((assignment) => {
      const other = shifts.get(assignment.shiftId);
      return other ? [{ employeeId, interval: new ShiftInterval(other.startsAt, other.endsAt) }] : [];
    });
    const margin = minimumRestMinutes * 60_000;
    const publishedRows = await tx.assignment.findMany({
      where: { organizationId, employeeId, revision: { organizationId, scheduleId: { not: scheduleId }, status: 'PUBLISHED' },
        shift: { startsAt: { lt: new Date(shift.endsAt.getTime() + margin) }, endsAt: { gt: new Date(shift.startsAt.getTime() - margin) } } },
      select: { shift: { select: { startsAt: true, endsAt: true } } },
    });
    const publishedDuties = publishedRows.map(({ shift: other }) => ({ employeeId, interval: new ShiftInterval(other.startsAt, other.endsAt) }));
    assertNoOverlappingDuty(candidate, [...revisionDuties, ...publishedDuties]);
    assertMinimumRest(candidate, [...revisionDuties, ...publishedDuties], minimumRestMinutes);
  }

  private mapDomainError(error: unknown): never {
    if (error instanceof NotFoundException || error instanceof ConflictException || error instanceof BadRequestException) throw error;
    if (error instanceof Error) {
      if (error.message === 'SCHEDULE_REVISION_VERSION_CONFLICT' || error.message === 'SCHEDULE_REVISION_IMMUTABLE'
        || error.message === 'SCHEDULE_REVISION_SOURCE_NOT_PUBLISHED' || error.message === 'SCHEDULE_REVISION_SOURCE_STALE'
        || error.message === 'SCHEDULE_ASSIGNMENT_NOT_FOUND' || error.message === 'SCHEDULE_ASSIGNMENT_DUPLICATE'
        || error.message === 'SCHEDULE_ASSIGNMENT_CAPACITY_EXCEEDED' || error.message === 'SCHEDULE_UNVERIFIED_EXTERNAL_EDIT_LOCKED'
        || error.message === 'SCHEDULE_ASSIGNMENT_SWAP_TARGET_INVALID'
        || error.message === 'SCHEDULE_SOLVER_RESULT_NOT_VALIDATED' || error.message === 'SCHEDULE_RULESET_INVALID'
        || error.message === 'EMPLOYEE_SKILL_REQUIRED' || error.message === 'EMPLOYEE_APPROVED_LEAVE'
        || error.message === 'EMPLOYEE_SHIFT_OVERLAP' || error.message === 'INSUFFICIENT_REST'
        || error.message === 'SCHEDULE_SHIFT_QUALIFICATION_INVALID' || error.message === 'SCHEDULE_REVISION_ASSIGNMENT_INVALID') {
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
