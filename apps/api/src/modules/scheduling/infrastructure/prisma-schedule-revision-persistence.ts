import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, ScheduleRevisionStatus as PrismaRevisionStatus, ScheduleStatus as PrismaScheduleStatus } from '@prisma/client';
import { createHash, randomUUID } from 'node:crypto';
import { PrismaService } from '../../../shared/database/prisma.service';
import { normalizeSkillLabel } from '../../../shared/domain/skill-label';
import { AUDIT_OUTBOX_WRITER, AuditOutboxWriter } from '../../audit/application/audit-outbox.port';
import { verifyRuleSetVersion } from '../../policies/domain/rule-set-policy';
import { publishGenericRevision } from './prisma-generic-publisher';
import { dailyNeedRules } from '../domain/shift-plan-policy';
import {
  assertDraftRevisionForUpdate,
  forkPublishedRevision,
  ScheduleRevisionState,
  transitionRevision,
} from '../domain/schedule-aggregate';
import { assertMinimumRest, assertNoOverlappingDuty } from '../domain/assignment-policy';
import { ShiftInterval } from '../domain/shift-interval';
import { localCalendarDate, verifiedSolverAssignments, verifiedGenericSolverAssignments } from '../domain/schedule-calendar';
import { ScheduleRevisionStatus } from '../domain/schedule-status';
import { ScheduleAssignmentCommand } from '../domain/schedule-assignment';
import { compareScheduleRevisions, RevisionDiffSnapshot } from '../domain/schedule-revision-diff';
import { PublicationCandidate, validateScheduleForPublication } from '../domain/schedule-publication-policy';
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

const revisionHistoryInclude = {
  ...revisionInclude,
  parentRevision: { include: revisionInclude },
  solverInputSnapshots: { orderBy: { createdAt: 'desc' as const }, take: 1, select: { jobId: true, snapshotHash: true } },
  generationJobs: { orderBy: { createdAt: 'desc' as const }, take: 1, select: { jobId: true, snapshotHash: true } },
} satisfies Prisma.ScheduleRevisionInclude;

type RevisionHistoryRow = Prisma.ScheduleRevisionGetPayload<{ include: typeof revisionHistoryInclude }>;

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
      const startDate = date(input.startDate);
      const endDate = date(input.endDate);
      // A month/department has one schedule aggregate. Re-generating creates a
      // new immutable revision under it, instead of another calendar card.
      // The workspace advisory lock serializes concurrent create requests.
      const existingRows = await tx.schedule.findMany({
        where: { organizationId, departmentId: department.id, startDate, endDate },
        include: {
          revisions: {
            where: { organizationId },
            orderBy: { revisionNumber: 'desc' },
            take: 1,
            include: { _count: { select: { shifts: true, generationJobs: true, solverInputSnapshots: true } } },
          },
        },
      });
      // Schedule itself has no creation timestamp. Use the latest revision
      // activity when older releases have already created duplicate aggregates.
      const existing = existingRows.sort((left, right) =>
        (right.revisions[0]?.updatedAt.getTime() ?? 0) - (left.revisions[0]?.updatedAt.getTime() ?? 0),
      )[0];

      if (existing) {
        const latest = existing.revisions[0];
        if (latest?.status === 'GENERATING') throw new ConflictException('SCHEDULE_GENERATION_IN_PROGRESS');

        // A previous request may have created the schedule but failed before
        // preparing shifts. Reuse that untouched draft so a retry is harmless.
        if (latest?.status === 'DRAFT' && latest._count.shifts === 0
          && latest._count.generationJobs === 0 && latest._count.solverInputSnapshots === 0) {
          return tx.schedule.findUniqueOrThrow({
            where: { id_organizationId: { id: existing.id, organizationId } },
            include: { revisions: { where: { id: latest.id }, include: revisionInclude } },
          });
        }

        const revisionNumber = (latest?.revisionNumber ?? 0) + 1;
        const revision = await tx.scheduleRevision.create({
          data: {
            organizationId,
            scheduleId: existing.id,
            revisionNumber,
            status: 'DRAFT',
            version: 1,
            startDate,
            endDate,
            parentRevisionId: latest?.id,
          },
        });
        await this.appendAudit(tx, { ...audit, eventId: randomUUID() }, organizationId, revision.id,
          'schedule.revision.created', 'ScheduleRevision', {
            revisionNumber: String(revision.revisionNumber),
            parentRevisionId: latest?.id ?? null,
            reason: 'REGENERATION',
          });
        return tx.schedule.findUniqueOrThrow({
          where: { id_organizationId: { id: existing.id, organizationId } },
          include: { revisions: { where: { id: revision.id }, include: revisionInclude } },
        });
      }

      const schedule = await tx.schedule.create({
        data: {
          organizationId,
          departmentId: department.id,
          name: input.name,
          startDate,
          endDate,
          revisions: { create: { revisionNumber: 1, status: 'DRAFT', version: 1, startDate, endDate } },
        },
        include: { revisions: { include: revisionInclude } },
      });
      await this.appendAudit(tx, audit, organizationId, schedule.id, 'schedule.created', 'Schedule', { departmentId: department.id });
      const initialRevision = schedule.revisions[0];
      if (initialRevision) await this.appendAudit(tx, { ...audit, eventId: randomUUID() }, organizationId, initialRevision.id,
        'schedule.revision.created', 'ScheduleRevision', { revisionNumber: String(initialRevision.revisionNumber) });
      return schedule;
    }, { maxWait: 5_000, timeout: 15_000 });
  }

  async prepareDraftShifts(organizationId: string, scheduleId: string, revisionId: string, expectedVersion: number, audit: ScheduleRevisionAuditContext) {
    return this.db.$transaction(async (tx) => {
      await this.lockSchedule(tx, organizationId, scheduleId);
      const [schedule, revision, organization, ruleSet] = await Promise.all([
        tx.schedule.findFirst({ where: { id: scheduleId, organizationId }, select: { departmentId: true } }),
        tx.scheduleRevision.findFirst({ where: { id: revisionId, scheduleId, organizationId }, include: { _count: { select: { shifts: true } } } }),
        tx.organization.findFirst({ where: { id: organizationId }, select: { timezone: true, industryProfile: { select: { code: true } } } }),
        tx.ruleSet.findUnique({ where: { organizationId }, select: { id: true, currentVersion: true } }),
      ]);
      if (!schedule) throw new NotFoundException('SCHEDULE_NOT_FOUND');
      if (!revision) throw new NotFoundException('SCHEDULE_REVISION_NOT_FOUND');
      if (revision.status !== 'DRAFT' || revision.version !== expectedVersion) throw new ConflictException('SCHEDULE_REVISION_VERSION_CONFLICT');
      if (revision._count.shifts > 0) throw new ConflictException('SCHEDULE_SHIFTS_ALREADY_PREPARED');
      if (!organization) throw new NotFoundException('WORKSPACE_NOT_FOUND');
      const startDate = isoDate(revision.startDate);
      const endDate = isoDate(revision.endDate);
      const days = (Date.parse(`${endDate}T00:00:00Z`) - Date.parse(`${startDate}T00:00:00Z`)) / 86_400_000 + 1;
      if (days < 1 || days > 93) throw new BadRequestException('SCHEDULE_GENERATION_RANGE_INVALID');
      const isGeneric = (organization.industryProfile?.code ?? 'HEALTHCARE') !== 'HEALTHCARE';
      if (isGeneric && process.env.GP05_GENERIC_SOLVER_ENABLED !== 'true') throw new BadRequestException('SOLVER_V3_NOT_ENABLED');
      const selectedProfile = isGeneric ? await tx.workspaceRuleProfile.findUnique({
        where: { organizationId }, include: { versions: { orderBy: { version: 'desc' }, take: 1 } },
      }) : null;
      const profileVersion = selectedProfile?.versions.find(row => row.version === selectedProfile.currentVersion) ?? null;
      if (isGeneric && !profileVersion) throw new BadRequestException('SCHEDULE_RULE_PROFILE_REQUIRED');
      if (!isGeneric && (!ruleSet || ruleSet.currentVersion < 1)) throw new BadRequestException('SCHEDULE_RULESET_REQUIRED');
      const rulesetVersion = !isGeneric && ruleSet ? await tx.ruleSetVersion.findFirst({
        where: { ruleSetId: ruleSet.id, organizationId, version: ruleSet.currentVersion },
      }) : null;
      if (!isGeneric && !rulesetVersion) throw new BadRequestException('SCHEDULE_RULESET_REQUIRED');
      if (rulesetVersion) {
        try { verifyRuleSetVersion(rulesetVersion); }
        catch { throw new BadRequestException('SCHEDULE_RULESET_CHECKSUM_INVALID'); }
      }

      const [ruleRows, holidays] = await Promise.all([
        tx.shiftNeedRule.findMany({ where: { organizationId, active: true, shiftType: { active: true } }, include: { shiftType: { select: { id: true, startMinute: true, durationMinutes: true } } } }),
        tx.workspaceHoliday.findMany({ where: { organizationId, active: true, date: { gte: revision.startDate, lte: revision.endDate } }, select: { date: true } }),
      ]);
      const rules = ruleRows.map((row) => ({ id: row.id, shiftTypeId: row.shiftTypeId, dayType: row.dayType,
        weekday: row.weekday, requiredCount: row.requiredCount, profession: row.profession ?? undefined,
        jobCategoryId: row.jobCategoryId, requiredSkillCode: row.requiredSkillCode, active: row.active }));
      const needs = dailyNeedRules(rules, holidays.map(({ date }) => isoDate(date)), startDate, endDate);
      if (!needs.length) throw new BadRequestException('SCHEDULE_SHIFT_NEEDS_REQUIRED');
      const rulesById = new Map(ruleRows.map((row) => [row.id, row]));
      const rows = needs.map((need) => {
        const source = rulesById.get(need.ruleId);
        if (!source) throw new BadRequestException('SCHEDULE_SHIFT_NEED_INVALID');
        const startsAt = zonedLocalStart(need.localDate, source.shiftType.startMinute, organization.timezone);
        const endsAt = new Date(startsAt.getTime() + source.shiftType.durationMinutes * 60_000);
        return { organizationId, scheduleId, revisionId, shiftTypeId: source.shiftTypeId, startsAt, endsAt,
          requiredCount: need.requiredCount, requiredSkillCode: need.requiredSkillCode,
          ...(isGeneric ? { jobCategoryId: source.jobCategoryId } : {}) };
      });
      if (isGeneric && rows.some(row => !('jobCategoryId' in row) || !row.jobCategoryId)) throw new BadRequestException('SCHEDULE_SHIFT_CATEGORY_REQUIRED');
      await tx.shiftInstance.createMany({ data: rows });
      const updated = await tx.scheduleRevision.updateMany({
        where: { id: revisionId, scheduleId, organizationId, status: 'DRAFT', version: expectedVersion },
        data: { ...(isGeneric ? { ruleProfileVersionId: profileVersion!.id } : { rulesetVersionId: rulesetVersion!.id }), version: { increment: 1 } },
      });
      if (updated.count !== 1) throw new ConflictException('SCHEDULE_REVISION_VERSION_CONFLICT');
      await tx.schedule.update({ where: { id_organizationId: { id: scheduleId, organizationId } }, data: { version: { increment: 1 } } });
      await this.appendAudit(tx, audit, organizationId, revisionId, 'schedule.revision.shifts_prepared', 'ScheduleRevision', {
        shiftCount: String(rows.length), ...(isGeneric ? { ruleProfileVersionId: profileVersion!.id } : { rulesetVersionId: rulesetVersion!.id }), startDate, endDate,
      });
      return { scheduleId, revisionId, status: 'DRAFT', version: expectedVersion + 1, shiftCount: rows.length, rulesetVersionId: rulesetVersion?.id ?? null, ruleProfileVersionId: profileVersion?.id ?? null };
    }, { maxWait: 5_000, timeout: 20_000, isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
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
        include: revisionHistoryInclude,
      }),
    ]);
    const revisionIds = items.map(({ id }) => id);
    const events = await this.db.auditEvent.findMany({
      where: { organizationId, OR: [
        { aggregateType: 'ScheduleRevision', aggregateId: { in: revisionIds } },
        { aggregateType: 'Schedule', aggregateId: scheduleId, action: 'schedule.created' },
      ] },
      orderBy: { createdAt: 'asc' }, select: { aggregateId: true, aggregateType: true, action: true, actorId: true },
    });
    const byRevision = new Map<string, typeof events>();
    for (const event of events) if (event.aggregateType === 'ScheduleRevision') {
      byRevision.set(event.aggregateId, [...(byRevision.get(event.aggregateId) ?? []), event]);
    }
    const scheduleCreator = events.find(({ aggregateType, aggregateId, action }) => aggregateType === 'Schedule' && aggregateId === scheduleId && action === 'schedule.created')?.actorId ?? null;
    return {
      items: items.map((item) => ({
        id: item.id,
        scheduleId: item.scheduleId,
        revisionNumber: item.revisionNumber,
        parentRevisionId: item.parentRevisionId,
        status: item.status,
        version: item.version,
        startDate: item.startDate,
        endDate: item.endDate,
        rulesetVersionId: item.rulesetVersionId,
        ...this.revisionMetadata(item, byRevision.get(item.id) ?? [], scheduleCreator),
        changeSummary: compareScheduleRevisions(item.parentRevision ?? { shifts: [] }, item).summary,
      })),
      pagination: { page, pageSize, totalItems, totalPages: Math.ceil(totalItems / pageSize) },
    };
  }

  async compareRevisions(organizationId: string, scheduleId: string, baseRevisionId: string, targetRevisionId: string) {
    const schedule = await this.db.schedule.findFirst({ where: { id: scheduleId, organizationId }, select: { id: true } });
    if (!schedule) throw new NotFoundException('SCHEDULE_NOT_FOUND');
    const [base, target] = await Promise.all([
      this.db.scheduleRevision.findFirst({ where: { id: baseRevisionId, scheduleId, organizationId }, include: revisionHistoryInclude }),
      this.db.scheduleRevision.findFirst({ where: { id: targetRevisionId, scheduleId, organizationId }, include: revisionHistoryInclude }),
    ]);
    if (!base || !target) throw new NotFoundException('SCHEDULE_REVISION_NOT_FOUND');
    const auditEvents = await this.db.auditEvent.findMany({
      where: { organizationId, OR: [
        { aggregateType: 'ScheduleRevision', aggregateId: { in: [base.id, target.id] } },
        { aggregateType: 'Schedule', aggregateId: scheduleId, action: 'schedule.created' },
      ] },
      orderBy: { createdAt: 'asc' }, select: { aggregateId: true, action: true, actorId: true },
    });
    const eventsById = new Map<string, typeof auditEvents>();
    for (const event of auditEvents) if (event.action !== 'schedule.created') eventsById.set(event.aggregateId, [...(eventsById.get(event.aggregateId) ?? []), event]);
    const scheduleCreator = auditEvents.find(({ action, aggregateId }) => action === 'schedule.created' && aggregateId === scheduleId)?.actorId ?? null;
    return {
      baseRevision: this.revisionMetadata(base, eventsById.get(base.id) ?? [], scheduleCreator),
      targetRevision: this.revisionMetadata(target, eventsById.get(target.id) ?? [], scheduleCreator),
      ...compareScheduleRevisions(base, target),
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
              logicalShiftId: shift.logicalShiftId,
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

  async clearRevisionAssignments(organizationId: string, scheduleId: string, revisionId: string, expectedVersion: number, audit: ScheduleRevisionAuditContext) {
    try {
      return await this.db.$transaction(async (tx) => {
        await this.lockSchedule(tx, organizationId, scheduleId);
        const schedule = await tx.schedule.findFirst({ where: { id: scheduleId, organizationId }, select: { id: true } });
        if (!schedule) throw new NotFoundException('SCHEDULE_NOT_FOUND');
        const revision = await tx.scheduleRevision.findFirst({ where: { id: revisionId, scheduleId, organizationId }, include: revisionInclude });
        if (!revision) throw new NotFoundException('SCHEDULE_REVISION_NOT_FOUND');
        if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1 || revision.version !== expectedVersion) {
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
        const removedCount = baseAssignments.length;
        if (removedCount === 0) throw new ConflictException('SCHEDULE_ASSIGNMENTS_EMPTY');
        if (solver) {
          await tx.assignment.deleteMany({ where: { organizationId, revisionId } });
          await tx.assignment.createMany({ data: baseAssignments.map((assignment) => ({
            organizationId, revisionId, shiftId: assignment.shiftId, employeeId: assignment.employeeId, source: 'GENERATED' as const,
          })) });
        }
        const deleted = await tx.assignment.deleteMany({ where: { organizationId, revisionId } });
        if (deleted.count !== removedCount) throw new ConflictException('SCHEDULE_ASSIGNMENT_STATE_CONFLICT');

        const changed = await tx.scheduleRevision.updateMany({
          where: { id: revisionId, scheduleId, organizationId, status: revision.status, version: expectedVersion },
          data: { status: 'DRAFT', version: { increment: 1 } },
        });
        if (changed.count !== 1) throw new ConflictException('SCHEDULE_REVISION_VERSION_CONFLICT');
        await tx.schedule.update({ where: { id_organizationId: { id: scheduleId, organizationId } }, data: { version: { increment: 1 } } });
        await this.appendAudit(tx, audit, organizationId, revisionId, 'schedule.assignments.cleared', 'ScheduleRevision', { removedCount: String(removedCount) });
        return tx.scheduleRevision.findUniqueOrThrow({ where: { id: revisionId }, include: revisionInclude });
      }, { maxWait: 5_000, timeout: 15_000 });
    } catch (error) {
      this.mapDomainError(error);
    }
  }

  async clearRevisionShifts(organizationId: string, scheduleId: string, revisionId: string, expectedVersion: number, audit: ScheduleRevisionAuditContext) {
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
        if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1 || revision.version !== expectedVersion) {
          throw new ConflictException('SCHEDULE_REVISION_VERSION_CONFLICT');
        }
        if (revision.status === 'PUBLISHED' || revision.status === 'ARCHIVED' || revision.status === 'GENERATING') {
          throw new ConflictException('SCHEDULE_REVISION_IMMUTABLE');
        }
        if (revision.shifts.length === 0) throw new ConflictException('SCHEDULE_SHIFTS_EMPTY');

        const shiftIds = revision.shifts.map(({ id }) => id);
        const removedAssignmentCount = revision.shifts.reduce((total, shift) => total + shift.assignments.length, 0);
        // Delete assignments explicitly instead of depending only on the FK
        // cascade: some existing local databases may have an older constraint.
        const assignments = await tx.assignment.deleteMany({
          where: { organizationId, revisionId, shiftId: { in: shiftIds } },
        });
        if (assignments.count !== removedAssignmentCount) throw new ConflictException('SCHEDULE_ASSIGNMENT_STATE_CONFLICT');
        const removed = await tx.shiftInstance.deleteMany({ where: { organizationId, scheduleId, revisionId, id: { in: shiftIds } } });
        if (removed.count !== shiftIds.length) throw new ConflictException('SCHEDULE_SHIFT_STATE_CONFLICT');

        const changed = await tx.scheduleRevision.updateMany({
          where: { id: revisionId, scheduleId, organizationId, status: revision.status, version: expectedVersion },
          data: { status: 'DRAFT', version: { increment: 1 } },
        });
        if (changed.count !== 1) throw new ConflictException('SCHEDULE_REVISION_VERSION_CONFLICT');
        await tx.schedule.update({ where: { id_organizationId: { id: scheduleId, organizationId } }, data: { version: { increment: 1 } } });
        await this.appendAudit(tx, audit, organizationId, revisionId, 'schedule.shifts.cleared', 'ScheduleRevision', {
          removedShiftCount: String(removed.count),
          removedAssignmentCount: String(removedAssignmentCount),
        });
        return tx.scheduleRevision.findUniqueOrThrow({ where: { id: revisionId }, include: revisionInclude });
      }, { maxWait: 5_000, timeout: 15_000 });
    } catch (error) {
      this.mapDomainError(error);
    }
  }

  async clearMonthShifts(organizationId: string, year: number, month: number, audit: ScheduleRevisionAuditContext) {
    const monthStart = new Date(Date.UTC(year, month - 1, 1));
    const monthEndExclusive = new Date(Date.UTC(year, month, 1));
    return this.db.$transaction(async (tx) => {
      await this.lockWorkspace(tx, organizationId);
      const schedules = await tx.schedule.findMany({
        where: {
          organizationId,
          revisions: { some: { organizationId, startDate: { lt: monthEndExclusive }, endDate: { gte: monthStart } } },
        },
        select: { id: true },
      });
      const summary = {
        year, month, schedulesCleared: 0, revisionsCleared: 0, shiftsRemoved: 0,
        assignmentsRemoved: 0, generationJobsCancelled: 0, publishedPreserved: 0, archivedPreserved: 0,
      };

      for (const candidate of schedules) {
        await this.lockSchedule(tx, organizationId, candidate.id);
        // Match the calendar read model: only the latest revision of each
        // schedule is visible, and published/archive snapshots stay immutable.
        const revision = await tx.scheduleRevision.findFirst({
          where: { scheduleId: candidate.id, organizationId },
          orderBy: { revisionNumber: 'desc' },
          include: revisionInclude,
        });
        if (!revision || revision.startDate >= monthEndExclusive || revision.endDate < monthStart) continue;
        if (revision.status === 'PUBLISHED') { summary.publishedPreserved += 1; continue; }
        if (revision.status === 'ARCHIVED') { summary.archivedPreserved += 1; continue; }
        if (!['DRAFT', 'READY', 'GENERATING'].includes(revision.status)) continue;
        if (revision.shifts.length === 0 && revision.status !== 'GENERATING') continue;

        // Mark jobs cancelled first. A running worker checks this DB state
        // before persisting solver output, so it cannot repopulate the cleared revision.
        const cancelledJobs = await tx.generationJob.updateMany({
          where: { organizationId, scheduleId: candidate.id, revisionId: revision.id, status: { in: ['QUEUED', 'RUNNING'] } },
          data: { status: 'CANCELLED', cancelledAt: new Date(), errorCode: null },
        });
        const changed = await tx.scheduleRevision.updateMany({
          where: { id: revision.id, scheduleId: candidate.id, organizationId, status: revision.status, version: revision.version },
          data: { status: 'DRAFT', version: { increment: 1 } },
        });
        if (changed.count !== 1) throw new ConflictException('SCHEDULE_REVISION_VERSION_CONFLICT');

        const shiftIds = revision.shifts.map(({ id }) => id);
        const assignmentCount = revision.shifts.reduce((total, shift) => total + shift.assignments.length, 0);
        if (shiftIds.length) {
          const assignments = await tx.assignment.deleteMany({ where: { organizationId, revisionId: revision.id, shiftId: { in: shiftIds } } });
          if (assignments.count !== assignmentCount) throw new ConflictException('SCHEDULE_ASSIGNMENT_STATE_CONFLICT');
          const shifts = await tx.shiftInstance.deleteMany({ where: { organizationId, scheduleId: candidate.id, revisionId: revision.id, id: { in: shiftIds } } });
          if (shifts.count !== shiftIds.length) throw new ConflictException('SCHEDULE_SHIFT_STATE_CONFLICT');
          summary.shiftsRemoved += shifts.count;
          summary.assignmentsRemoved += assignments.count;
        }
        await tx.schedule.update({
          where: { id_organizationId: { id: candidate.id, organizationId } },
          data: { status: 'DRAFT', version: { increment: 1 } },
        });
        summary.schedulesCleared += 1;
        summary.revisionsCleared += 1;
        summary.generationJobsCancelled += cancelledJobs.count;
        await this.appendAudit(tx, { ...audit, eventId: randomUUID() }, organizationId, revision.id,
          'schedule.calendar.shifts.cleared', 'ScheduleRevision', {
            year: String(year), month: String(month), removedShiftCount: String(shiftIds.length),
            removedAssignmentCount: String(assignmentCount), cancelledJobCount: String(cancelledJobs.count),
          });
      }
      return summary;
    }, { maxWait: 5_000, timeout: 30_000 });
  }

  async transitionRevision(organizationId: string, scheduleId: string, revisionId: string, expectedVersion: number, status: ScheduleRevisionStatus, audit: ScheduleRevisionAuditContext) {
    if (String(status) === 'PUBLISHED') throw new ConflictException('SCHEDULE_PUBLISH_ENDPOINT_REQUIRED');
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
          orderBy: { createdAt: 'desc' }, select: { jobId: true, snapshotHash: true, result: true, status: true, contractVersion: true, ruleProfileVersionId: true, sourceRevisionVersion: true } });
        if (current.ruleProfileVersionId && (!latestJob || latestJob.contractVersion !== '3.0'
          || latestJob.ruleProfileVersionId !== current.ruleProfileVersionId
          || latestJob.sourceRevisionVersion + 1 !== current.version))
          throw new ConflictException('SCHEDULE_V3_VALIDATED_GENERATION_REQUIRED');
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

  async publishRevision(organizationId: string, scheduleId: string, revisionId: string, expectedVersion: number, idempotencyKey: string, audit: ScheduleRevisionAuditContext) {
    try {
      return await this.db.$transaction(async (tx) => {
        await tx.$queryRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`${organizationId}:schedule-publish:${idempotencyKey}`}, 0)) IS NULL AS locked`);
        const replay = await tx.auditEvent.findFirst({
          where: { organizationId, action: 'schedule.revision.published', payload: { path: ['idempotencyKey'], equals: idempotencyKey } },
          select: { aggregateId: true },
        });
        if (replay) {
          if (replay.aggregateId !== revisionId) throw new ConflictException('SCHEDULE_PUBLISH_IDEMPOTENCY_KEY_REUSED');
          const alreadyPublished = await tx.scheduleRevision.findFirst({ where: { id: revisionId, scheduleId, organizationId, status: 'PUBLISHED' }, include: revisionInclude });
          if (!alreadyPublished) throw new ConflictException('SCHEDULE_REVISION_VERSION_CONFLICT');
          return alreadyPublished;
        }

        await this.lockSchedule(tx, organizationId, scheduleId);
        const schedule = await tx.schedule.findFirst({ where: { id: scheduleId, organizationId }, select: { id: true, departmentId: true } });
        if (!schedule) throw new NotFoundException('SCHEDULE_NOT_FOUND');
        const revision = await tx.scheduleRevision.findFirst({
          where: { id: revisionId, scheduleId, organizationId },
          include: { shifts: { include: { shiftType: true, assignments: true }, orderBy: { startsAt: 'asc' } } },
        });
        if (!revision) throw new NotFoundException('SCHEDULE_REVISION_NOT_FOUND');
        if (revision.status !== 'READY' || revision.version !== expectedVersion) throw new ConflictException('SCHEDULE_REVISION_VERSION_CONFLICT');
        if (revision.ruleProfileVersionId) {
          if (process.env.GP05_GENERIC_SOLVER_ENABLED !== 'true') throw new ConflictException('SOLVER_V3_NOT_ENABLED');
          return publishGenericRevision(tx,this.auditOutbox,organizationId,scheduleId,
            revisionId,expectedVersion,idempotencyKey,audit);
        }
        if (!revision.rulesetVersionId) throw new ConflictException('SCHEDULE_RULESET_REQUIRED');
        const rulesetRow = await tx.ruleSetVersion.findFirst({ where: { id: revision.rulesetVersionId, organizationId },
          select: { id: true, version: true, schemaVersion: true, checksum: true, snapshot: true,
            ruleSet: { select: { currentVersion: true } } } });
        if (!rulesetRow) throw new ConflictException('SCHEDULE_RULESET_INVALID');
        if (rulesetRow.version !== rulesetRow.ruleSet.currentVersion) throw new ConflictException('SCHEDULE_RULESET_STALE');
        let ruleset: ReturnType<typeof verifyRuleSetVersion>;
        try { ruleset = verifyRuleSetVersion(rulesetRow); } catch { throw new ConflictException('SCHEDULE_RULESET_INVALID'); }
        if (!revision.shifts.length) throw new ConflictException('SCHEDULE_REVISION_EMPTY');

        const latestJob = await tx.generationJob.findFirst({ where: { organizationId, scheduleId, revisionId },
          orderBy: [{ createdAt: 'desc' }, { jobId: 'desc' }],
          select: { jobId: true, snapshotHash: true, sourceRevisionVersion: true, result: true, status: true } });
        let solverProjection: ReturnType<typeof verifiedSolverAssignments>;
        if (latestJob) {
          solverProjection = await this.currentSolverProjection(tx, organizationId, scheduleId, revision);
          if (latestJob.status !== 'COMPLETED'
            || !hasIndependentValidation(latestJob.result, latestJob.jobId, organizationId, scheduleId, revisionId, latestJob.snapshotHash)) {
            throw new ConflictException('SCHEDULE_SOLVER_RESULT_NOT_VALIDATED');
          }
          if (solverProjection) this.assertNoUnverifiedExternalWarning(solverProjection);
        }

        const storedAssignments = revision.shifts.flatMap((shift) => shift.assignments.map((assignment) => ({
          employeeId: assignment.employeeId, shiftId: shift.id, source: assignment.source,
        })));
        const candidateAssignments = solverProjection?.assignments ?? storedAssignments;
        const employeeIds = [...new Set(candidateAssignments.map(({ employeeId }) => employeeId))];
        const starts = revision.shifts.map(({ startsAt }) => startsAt.getTime());
        const ends = revision.shifts.map(({ endsAt }) => endsAt.getTime());
        const minimumStart = new Date(Math.min(...starts));
        const maximumEnd = new Date(Math.max(...ends));
        const historicalFrom = new Date(minimumStart.getTime() - 14 * 86_400_000);
        const historicalUntil = new Date(maximumEnd.getTime() + 14 * 86_400_000);
        const revisionEndExclusive = new Date(revision.endDate.getTime()); revisionEndExclusive.setUTCDate(revisionEndExclusive.getUTCDate() + 1);
        const [organization, employees, rules, holidays, approvedRows, unavailableRows, publishedRows, temporaryRows] = await Promise.all([
          tx.organization.findFirst({ where: { id: organizationId }, select: { timezone: true, industryProfile: { select: { code: true } } } }),
          tx.employee.findMany({ where: { organizationId, id: { in: employeeIds } }, include: { skills: { select: { code: true } }, jobCategory: { select: { code: true } } } }),
          tx.shiftNeedRule.findMany({ where: { organizationId, active: true, shiftTypeId: { in: revision.shifts.map(({ shiftTypeId }) => shiftTypeId) } },
            select: { shiftTypeId: true, dayType: true, weekday: true, requiredCount: true, profession: true, requiredSkillCode: true } }),
          tx.workspaceHoliday.findMany({ where: { organizationId, active: true, date: { gte: revision.startDate, lt: revisionEndExclusive } }, select: { date: true } }),
          tx.leaveRequest.findMany({ where: { organizationId, employeeId: { in: employeeIds }, status: 'APPROVED', startsAt: { lt: maximumEnd }, endsAt: { gt: minimumStart } }, select: { employeeId: true, startsAt: true, endsAt: true } }),
          tx.availability.findMany({ where: { organizationId, employeeId: { in: employeeIds }, kind: 'UNAVAILABLE', startsAt: { lt: maximumEnd }, endsAt: { gt: minimumStart } }, select: { employeeId: true, startsAt: true, endsAt: true } }),
          tx.assignment.findMany({ where: { organizationId, employeeId: { in: employeeIds }, revision: { organizationId, scheduleId: { not: scheduleId }, status: 'PUBLISHED' },
            shift: { startsAt: { lt: historicalUntil }, endsAt: { gt: historicalFrom } } }, select: { employeeId: true, shift: { select: { startsAt: true, endsAt: true } } } }),
          tx.temporaryStaffingRequest.findMany({ where: { organizationId, status: { in: ['UNVERIFIED_EXTERNAL', 'MANUALLY_CONFIRMED'] }, startsAt: { lt: maximumEnd }, endsAt: { gt: minimumStart } },
            select: { startsAt: true, endsAt: true, status: true } }),
        ]);
        if (!organization) throw new NotFoundException('WORKSPACE_NOT_FOUND');
        if ((organization.industryProfile?.code ?? 'HEALTHCARE') !== 'HEALTHCARE') throw new ConflictException('SOLVER_V3_REQUIRED_FOR_SECTOR');

        const holidayDates = new Set(holidays.map(({ date }) => date.toISOString().slice(0, 10)));
        const publicationShifts = revision.shifts.map((shift) => {
          if (shift.startsAt < revision.startDate || shift.startsAt >= revisionEndExclusive) throw new ConflictException('SCHEDULE_SHIFT_OUTSIDE_REVISION');
          if (!shift.shiftType.active) throw new ConflictException('SCHEDULE_SHIFT_TYPE_INACTIVE');
          const localDate = localCalendarDate(shift.startsAt, organization.timezone);
          const weekday = new Date(`${localDate}T00:00:00.000Z`).getUTCDay();
          const holiday = holidayDates.has(localDate);
          const dayType = holiday ? 'HOLIDAY' : weekday === 0 || weekday === 6 ? 'WEEKEND' : 'WEEKDAY';
          const matching = (type: 'WEEKDAY' | 'WEEKEND' | 'HOLIDAY') => rules.filter((rule) => rule.shiftTypeId === shift.shiftTypeId
            && rule.dayType === type && (rule.weekday === null || rule.weekday === weekday)
            && (rule.requiredSkillCode === null || rule.requiredSkillCode === shift.requiredSkillCode));
          let applicable = matching(dayType);
          if (holiday && !applicable.length) applicable = matching(weekday === 0 || weekday === 6 ? 'WEEKEND' : 'WEEKDAY');
          const sameQualification = applicable.filter((rule) => rule.requiredSkillCode === shift.requiredSkillCode);
          if (!sameQualification.length || !sameQualification.some((rule) => rule.requiredCount === shift.requiredCount)) {
            throw new ConflictException('SCHEDULE_SHIFT_NEED_CHANGED');
          }
          const professions = [...new Set(sameQualification.map(({ profession }) => profession))];
          if (professions.length !== 1) throw new ConflictException('SCHEDULE_SHIFT_PROFESSION_AMBIGUOUS');
          const localHour = Number(new Intl.DateTimeFormat('en', { timeZone: organization.timezone, hour: '2-digit', hourCycle: 'h23' }).format(shift.startsAt));
          return { id: shift.id, startsAt: shift.startsAt, endsAt: shift.endsAt, localDate,
            period: shift.shiftType.period ?? (localHour >= 19 || localHour < 7 ? 'NIGHT' as const : 'DAY' as const),
            profession: professions[0]!, requiredCount: shift.requiredCount, requiredSkillCode: shift.requiredSkillCode };
        });
        if (temporaryRows.some((period) => revision.shifts.some((shift) => shift.startsAt < period.endsAt && period.startsAt < shift.endsAt))) {
          throw new ConflictException('SCHEDULE_UNVERIFIED_EXTERNAL_STAFFING');
        }

        const dutyLocalDate = (shift: { startsAt: Date }) => localCalendarDate(shift.startsAt, organization.timezone);
        const publicationInput: PublicationCandidate = {
          policy: ruleset.snapshot,
          employees: employees.map((employee) => ({ id: employee.id, active: employee.active, profession: employee.profession ?? employee.jobCategory?.code ?? '__UNCLASSIFIED__',
            fte: Number(employee.fte), skills: employee.skills.map(({ code }) => code) })),
          shifts: publicationShifts,
          assignments: candidateAssignments,
          approvedAbsences: approvedRows,
          unavailablePeriods: unavailableRows,
          publishedDuties: publishedRows.map(({ employeeId, shift }) => ({ employeeId, startsAt: shift.startsAt, endsAt: shift.endsAt, localDate: dutyLocalDate(shift) })),
        };
        const violations = validateScheduleForPublication(publicationInput);
        if (violations.length) throw new ConflictException('SCHEDULE_HARD_RULES_FAILED');

        if (solverProjection) {
          const storedSourceByPair = new Map(storedAssignments.map(({ employeeId, shiftId, source }) => [`${employeeId}\0${shiftId}`, source]));
          await tx.assignment.deleteMany({ where: { organizationId, revisionId } });
          await tx.assignment.createMany({ data: candidateAssignments.map(({ employeeId, shiftId }) => ({ organizationId, revisionId, shiftId, employeeId,
            source: storedSourceByPair.get(`${employeeId}\0${shiftId}`) === 'MANUAL' ? 'MANUAL' : 'GENERATED' })) });
        }

        const changed = await tx.scheduleRevision.updateMany({ where: { id: revisionId, scheduleId, organizationId, status: 'READY', version: expectedVersion },
          data: { status: 'PUBLISHED', version: { increment: 1 }, publishedAt: new Date() } });
        if (changed.count !== 1) throw new ConflictException('SCHEDULE_REVISION_VERSION_CONFLICT');
        await tx.schedule.update({ where: { id_organizationId: { id: scheduleId, organizationId } },
          data: { status: 'PUBLISHED', currentPublishedRevisionId: revisionId, startDate: revision.startDate, endDate: revision.endDate, version: { increment: 1 } } });
        await this.appendAudit(tx, { ...audit, eventId: publishEventId(organizationId, idempotencyKey) }, organizationId, revisionId, 'schedule.revision.published', 'ScheduleRevision', {
          fromStatus: 'READY', toStatus: 'PUBLISHED', version: String(expectedVersion + 1), idempotencyKey,
          rulesetVersionId: rulesetRow.id, generationJobId: latestJob?.jobId ?? '', snapshotHash: latestJob?.snapshotHash ?? '',
          officialAdministrativeApproval: 'NOT_ASSERTED',
        });
        return tx.scheduleRevision.findUniqueOrThrow({ where: { id: revisionId }, include: revisionInclude });
      }, { maxWait: 5_000, timeout: 20_000, isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      if (isPrismaError(error, 'P2002') || isPrismaError(error, 'P2034')) {
        const committedEvent = await this.db.auditEvent.findUnique({ where: { eventId: publishEventId(organizationId, idempotencyKey) },
          select: { organizationId: true, action: true, aggregateId: true } });
        if (committedEvent) {
          if (committedEvent.organizationId !== organizationId || committedEvent.action !== 'schedule.revision.published'
            || committedEvent.aggregateId !== revisionId) throw new ConflictException('SCHEDULE_PUBLISH_IDEMPOTENCY_KEY_REUSED');
          const replay = await this.db.scheduleRevision.findFirst({ where: { id: revisionId, scheduleId, organizationId, status: 'PUBLISHED' }, include: revisionInclude });
          if (replay) return replay;
        }
      }
      this.mapDomainError(error);
    }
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

  private revisionMetadata(
    revision: RevisionHistoryRow,
    auditEvents: readonly { action: string; actorId: string }[],
    scheduleCreator: string | null,
  ) {
    const creation = auditEvents.find(({ action }) => action === 'schedule.revision.created' || action === 'schedule.revision.forked');
    const createdBy = creation?.actorId ?? (revision.revisionNumber === 1 ? scheduleCreator : null);
    const updatedBy = auditEvents.at(-1)?.actorId ?? createdBy;
    const snapshot = revision.solverInputSnapshots[0];
    const job = revision.generationJobs.find(({ jobId }) => jobId === snapshot?.jobId) ?? revision.generationJobs[0];
    return {
      createdBy,
      updatedBy,
      createdAt: revision.createdAt,
      updatedAt: revision.updatedAt,
      publishedAt: revision.publishedAt,
      snapshotHash: snapshot?.snapshotHash ?? job?.snapshotHash ?? null,
      generationJobId: snapshot?.jobId ?? job?.jobId ?? null,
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
    revision: { id: string; version: number; status: PrismaRevisionStatus; rulesetVersionId: string | null; ruleProfileVersionId: string | null },
  ) {
    const latestJob = await tx.generationJob.findFirst({
      where: { organizationId, scheduleId, revisionId: revision.id },
      orderBy: { createdAt: 'desc' },
      select: { jobId: true, snapshotHash: true, sourceRevisionVersion: true, result: true, status: true, contractVersion: true, ruleProfileVersionId: true },
    });
    if (!latestJob || latestJob.status !== 'COMPLETED') return undefined;
    const expectedVersionOffset = revision.status === 'GENERATING' ? 1 : revision.status === 'READY' ? 2 : revision.status === 'PUBLISHED' ? 3 : 0;
    if (expectedVersionOffset === 0 || latestJob.sourceRevisionVersion + expectedVersionOffset !== revision.version) return undefined;
    if (latestJob.contractVersion === '3.0') {
      if (!revision.ruleProfileVersionId || latestJob.ruleProfileVersionId !== revision.ruleProfileVersionId) return undefined;
      return verifiedGenericSolverAssignments(latestJob.result, {
        jobId: latestJob.jobId, tenantId: organizationId, scheduleId, revisionId: revision.id,
        snapshotHash: latestJob.snapshotHash, ruleProfileVersionId: revision.ruleProfileVersionId,
      });
    }
    if (!revision.rulesetVersionId) return undefined;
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
    if (error && typeof error === 'object' && 'code' in error && error.code === 'P2034') {
      throw new ConflictException('SCHEDULE_SOURCE_DATA_CHANGED_RETRY');
    }
    if (error && typeof error === 'object' && 'code' in error && error.code === 'P2002') {
      throw new ConflictException('SCHEDULE_PUBLISH_IDEMPOTENCY_KEY_REPLAY_RETRY');
    }
    if (error instanceof NotFoundException || error instanceof ConflictException || error instanceof BadRequestException) throw error;
    if (error instanceof Error) {
      if (error.message === 'SCHEDULE_REVISION_VERSION_CONFLICT' || error.message === 'SCHEDULE_REVISION_IMMUTABLE'
        || error.message === 'SCHEDULE_REVISION_SOURCE_NOT_PUBLISHED' || error.message === 'SCHEDULE_REVISION_SOURCE_STALE'
        || error.message === 'SCHEDULE_ASSIGNMENT_NOT_FOUND' || error.message === 'SCHEDULE_ASSIGNMENT_DUPLICATE'
        || error.message === 'SCHEDULE_ASSIGNMENT_CAPACITY_EXCEEDED' || error.message === 'SCHEDULE_UNVERIFIED_EXTERNAL_EDIT_LOCKED'
        || error.message === 'SCHEDULE_ASSIGNMENT_SWAP_TARGET_INVALID'
        || error.message === 'SCHEDULE_SOLVER_RESULT_NOT_VALIDATED' || error.message === 'SCHEDULE_RULESET_INVALID'
        || ['SCHEDULE_PUBLISH_IDEMPOTENCY_KEY_REUSED', 'SCHEDULE_PUBLISH_IDEMPOTENCY_KEY_REPLAY_RETRY', 'SCHEDULE_RULESET_REQUIRED',
          'SCHEDULE_RULESET_STALE', 'SCHEDULE_REVISION_EMPTY', 'SCHEDULE_SHIFT_OUTSIDE_REVISION', 'SCHEDULE_SHIFT_TYPE_INACTIVE',
          'SCHEDULE_SHIFT_NEED_CHANGED', 'SCHEDULE_SHIFT_PROFESSION_AMBIGUOUS',
          'SCHEDULE_UNVERIFIED_EXTERNAL_STAFFING', 'SCHEDULE_HARD_RULES_FAILED', 'SCHEDULE_SOURCE_DATA_CHANGED_RETRY'].includes(error.message)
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

function publishEventId(organizationId: string, idempotencyKey: string): string {
  const digest = createHash('sha256').update(`${organizationId}:schedule-publish:${idempotencyKey}`, 'utf8').digest('hex');
  const bytes = digest.slice(0, 32).split('');
  bytes[12] = '5';
  bytes[16] = ((Number.parseInt(bytes[16]!, 16) & 0x3) | 0x8).toString(16);
  const hex = bytes.join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function isPrismaError(error: unknown, code: string): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === code;
}

function date(value: string): Date {
  return new Date(`${value}T00:00:00.000Z`);
}

function isoDate(value: Date): string {
  return value.toISOString().slice(0, 10);
}

function zonedLocalStart(localDate: string, minuteOfDay: number, timeZone: string): Date {
  const [year, month, day] = localDate.split('-').map(Number);
  const target = Date.UTC(year, month - 1, day, Math.floor(minuteOfDay / 60), minuteOfDay % 60);
  let candidate = target;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(candidate));
    const get = (key: Intl.DateTimeFormatPartTypes) => Number(parts.find(({ type }) => type === key)?.value);
    const represented = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'));
    const correction = represented - candidate;
    if (correction === 0) break;
    candidate = target - correction;
  }
  const result = new Date(candidate);
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(result);
  const get = (key: Intl.DateTimeFormatPartTypes) => Number(parts.find(({ type }) => type === key)?.value);
  if (get('year') !== year || get('month') !== month || get('day') !== day || get('hour') !== Math.floor(minuteOfDay / 60) || get('minute') !== minuteOfDay % 60) {
    throw new BadRequestException('SCHEDULE_SHIFT_LOCAL_TIME_INVALID');
  }
  return result;
}

function hasIndependentValidation(value: Prisma.JsonValue | null, jobId: string, tenantId: string, scheduleId: string, revisionId: string, snapshotHash: string): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const result = value as Prisma.JsonObject;
  const attestation = result.independentValidation;
  if (!attestation || typeof attestation !== 'object' || Array.isArray(attestation)) return false;
  const proof = attestation as Prisma.JsonObject;
  return proof.valid === true && (
    (result.schemaVersion === '3.0' && proof.validatorVersion === '3'
      && proof.crossUnitTemporaryStaffing === 'NOT_PRESENT'
      && Array.isArray(proof.warnings) && proof.warnings.length === 0
      && Array.isArray(proof.violations) && proof.violations.length === 0)
    || (result.schemaVersion !== '3.0' && proof.validatorVersion === '1')
  )
    && result.jobId === jobId && result.tenantId === tenantId && result.scheduleId === scheduleId
    && result.revisionId === revisionId && result.snapshotHash === snapshotHash;
}
