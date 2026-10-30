import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, ScheduleRevisionStatus } from '@prisma/client';
import { randomUUID, createHash } from 'node:crypto';
import { PrismaService } from '../../../shared/database/prisma.service';
import { assertTenantQuota } from '../../billing/infrastructure/prisma-billing-quota';
import { AUDIT_OUTBOX_WRITER, AuditOutboxWriter } from '../../audit/application/audit-outbox.port';
import { verifyRuleSetVersion } from '../../policies/domain/rule-set-policy';
import { SolverSnapshotStore, SnapshotAuditContext } from '../application/solver-snapshot.port';
import { buildSolverInputSnapshotV2, canonicalizeJson } from '../domain/solver-input-snapshot';
import { SolverInputV2 } from '../domain/solver-contract-v2';
import { SolverInputV3 } from '../domain/solver-contract-v3';
import { verifySolverInputSnapshotV3 } from '../domain/solver-input-snapshot-v3';
import { createGenericGeneration } from './create-generic-generation';
import { decryptSnapshot, encryptSnapshot, parseSnapshotEncryptionKey, snapshotRetentionExpiry } from './solver-snapshot-cryptography';
import { observabilityMetrics } from '../../../shared/observability/observability-metrics';
import { writeStructuredLog } from '../../../shared/observability/structured-log';

@Injectable()
export class PrismaSolverSnapshotStore implements SolverSnapshotStore {
  constructor(private readonly db: PrismaService, @Inject(AUDIT_OUTBOX_WRITER) private readonly auditOutbox: AuditOutboxWriter) {}

  async create(tenantId: string, scheduleId: string, revisionId: string, expectedVersion: number, idempotencyKey: string, audit: SnapshotAuditContext) {
    const now = new Date();
    const key = parseSnapshotEncryptionKey(process.env.SOLVER_SNAPSHOT_ENCRYPTION_KEY);
    const keyId = process.env.SOLVER_SNAPSHOT_ENCRYPTION_KEY_ID ?? 'local-v1';
    if (!/^[A-Za-z0-9._-]{1,64}$/u.test(keyId)) throw new Error('SOLVER_SNAPSHOT_ENCRYPTION_KEY_ID_INVALID');
    const expiresAt = snapshotRetentionExpiry(now, process.env.SOLVER_SNAPSHOT_RETENTION_DAYS);

    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`${tenantId}:generation:${idempotencyKey}`}, 0)) IS NULL AS locked`);
      const existing = await tx.generationJob.findUnique({ where: { organizationId_idempotencyKey: { organizationId: tenantId, idempotencyKey } } });
      if (existing) {
        observabilityMetrics.observeGeneration({ outcome: 'idempotency_replay' });
        writeStructuredLog('info', 'generation.idempotency.replayed', { jobId: existing.jobId, requestId: audit.requestId, correlationId: audit.correlationId, outcome: 'idempotency_replay' });
        if (existing.scheduleId !== scheduleId || existing.revisionId !== revisionId) throw new ConflictException('GENERATION_IDEMPOTENCY_KEY_REUSED');
        const existingSnapshot = await tx.solverInputSnapshot.findFirst({ where: { jobId: existing.jobId, organizationId: tenantId }, select: { expiresAt: true } });
        return { jobId: existing.jobId, snapshotHash: existing.snapshotHash, expiresAt: existingSnapshot?.expiresAt ?? null, status: existing.status };
      }
      await assertTenantQuota(tx, tenantId, 'schedule:generate');
      await tx.$queryRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`${tenantId}:${scheduleId}`}, 0)) IS NULL AS locked`);
      const schedule = await tx.schedule.findFirst({ where: { id: scheduleId, organizationId: tenantId }, select: { departmentId: true, startDate: true, endDate: true } });
      const revision = await tx.scheduleRevision.findFirst({ where: { id: revisionId, scheduleId, organizationId: tenantId }, include: { shifts: { include: { shiftType: true, assignments: true }, orderBy: { startsAt: 'asc' } } } });
      if (!schedule || !revision) throw new NotFoundException('SCHEDULE_REVISION_NOT_FOUND');
      if (revision.status !== 'DRAFT' || revision.version !== expectedVersion) throw new ConflictException('SCHEDULE_REVISION_VERSION_CONFLICT');
      const sector = await tx.organization.findFirst({
        where:{id:tenantId},select:{industryProfile:{select:{code:true}}},
      });
      if((sector?.industryProfile?.code??'HEALTHCARE')!=='HEALTHCARE'){
        if (process.env.GP05_GENERIC_SOLVER_ENABLED !== 'true') throw new BadRequestException('SOLVER_V3_NOT_ENABLED');
        return createGenericGeneration(tx,this.auditOutbox,tenantId,scheduleId,revisionId,
          expectedVersion,idempotencyKey,audit,key,keyId,expiresAt);
      }
      if (!revision.rulesetVersionId) throw new BadRequestException('SOLVER_RULESET_VERSION_REQUIRED');
      const rulesetRow = await tx.ruleSetVersion.findFirst({ where: { id: revision.rulesetVersionId, organizationId: tenantId } });
      if (!rulesetRow) throw new BadRequestException('SOLVER_RULESET_VERSION_INVALID');
      let ruleset: ReturnType<typeof verifyRuleSetVersion>;
      try { ruleset = verifyRuleSetVersion({ schemaVersion: rulesetRow.schemaVersion, checksum: rulesetRow.checksum, snapshot: rulesetRow.snapshot }); }
      catch { throw new BadRequestException('SOLVER_RULESET_CHECKSUM_INVALID'); }

      const organization = await tx.organization.findFirst({ where: { id: tenantId }, select: { timezone: true, industryProfile: { select: { code: true } } } });
      if (!organization) throw new NotFoundException('WORKSPACE_NOT_FOUND');
      if ((organization.industryProfile?.code ?? 'HEALTHCARE') !== 'HEALTHCARE') {
        throw new BadRequestException('SOLVER_V3_REQUIRED_FOR_SECTOR');
      }
      const revisionEndExclusive = new Date(revision.endDate.getTime());
      revisionEndExclusive.setUTCDate(revisionEndExclusive.getUTCDate() + 1);
      const employees = await tx.employee.findMany({ where: { organizationId: tenantId, departmentId: schedule.departmentId, active: true }, include: { skills: { select: { code: true } } }, orderBy: { id: 'asc' } });
      if (employees.some((employee) => employee.profession === null)) throw new BadRequestException('SOLVER_V3_REQUIRED_FOR_GENERIC_ROLE');
      const shiftTypes = await tx.shiftType.findMany({ where: { organizationId: tenantId }, select: { id: true, period: true } });
      const needRules = await tx.shiftNeedRule.findMany({ where: { organizationId: tenantId, active: true }, select: { shiftTypeId: true, dayType: true, weekday: true, profession: true, requiredSkillCode: true } });
      const holidays = await tx.workspaceHoliday.findMany({ where: { organizationId: tenantId, active: true, date: { gte: revision.startDate, lt: revisionEndExclusive } }, select: { date: true } });
      const leaves = await tx.leaveRequest.findMany({ where: { organizationId: tenantId, status: 'APPROVED', employee: { departmentId: schedule.departmentId, active: true }, startsAt: { lt: revisionEndExclusive }, endsAt: { gt: revision.startDate } }, select: { employeeId: true, startsAt: true, endsAt: true } });
      const availability = await tx.availability.findMany({ where: { organizationId: tenantId, employee: { departmentId: schedule.departmentId, active: true }, startsAt: { lt: revisionEndExclusive }, endsAt: { gt: revision.startDate } }, select: { employeeId: true, kind: true, startsAt: true, endsAt: true, preferenceCode: true, weight: true } });

      const startAt = new Date(revision.startDate.getTime());
      startAt.setUTCDate(startAt.getUTCDate() - (process.env.SOLVER_HISTORICAL_WORKLOAD_DAYS === undefined ? 90 : parseBoundedInteger(process.env.SOLVER_HISTORICAL_WORKLOAD_DAYS, 1, 365, 'SOLVER_HISTORICAL_WORKLOAD_DAYS_INVALID')));
      const historyAssignments = await tx.assignment.findMany({
        where: {
          organizationId: tenantId,
          employee: { departmentId: schedule.departmentId },
          revision: { organizationId: tenantId, status: 'PUBLISHED' },
          shift: { startsAt: { gte: startAt }, endsAt: { lte: revision.startDate } },
        },
        include: { shift: { include: { shiftType: { select: { period: true } } } } },
      });
      const holidaySet = new Set(holidays.map((holiday) => holiday.date.toISOString().slice(0, 10)));
      const historyHolidays = await tx.workspaceHoliday.findMany({ where: { organizationId: tenantId, active: true, date: { gte: startAt, lt: revision.startDate } }, select: { date: true } });
      const historyHolidaySet = new Set(historyHolidays.map((holiday) => holiday.date.toISOString().slice(0, 10)));
      const historicalWorkload = employees.map((employee) => {
        const assigned = historyAssignments.filter((row) => row.employeeId === employee.id);
        const workload = { employeeId: employee.id, workMinutes: 0, nightMinutes: 0, weekendMinutes: 0, holidayMinutes: 0 };
        for (const row of assigned) {
          const minutes = Math.max(0, Math.round((row.shift.endsAt.getTime() - row.shift.startsAt.getTime()) / 60_000));
          workload.workMinutes += minutes;
          if (row.shift.shiftType.period === 'NIGHT') workload.nightMinutes += minutes;
          const local = localParts(row.shift.startsAt, organization.timezone);
          if (local.weekday === 'Sat' || local.weekday === 'Sun') workload.weekendMinutes += minutes;
          if (historyHolidaySet.has(local.date)) workload.holidayMinutes += minutes;
        }
        return workload;
      });

      const shifts = revision.shifts.map((shift) => {
        const local = localParts(shift.startsAt, organization.timezone);
        const dayType = holidaySet.has(local.date) ? 'HOLIDAY' : local.weekday === 'Sat' || local.weekday === 'Sun' ? 'WEEKEND' : 'WEEKDAY';
        const weekday = new Date(`${local.date}T00:00:00.000Z`).getUTCDay();
        const shiftPeriod = shiftTypes.find((item) => item.id === shift.shiftTypeId)?.period;
        const matchingRules = needRules.filter((rule) => rule.shiftTypeId === shift.shiftTypeId
          && rule.dayType === dayType
          && (rule.weekday === null || rule.weekday === weekday)
          && (rule.requiredSkillCode === null || rule.requiredSkillCode === shift.requiredSkillCode));
        const dailyRules = dayType === 'HOLIDAY' && matchingRules.length === 0
          ? needRules.filter((rule) => rule.shiftTypeId === shift.shiftTypeId
            && rule.dayType === (local.weekday === 'Sat' || local.weekday === 'Sun' ? 'WEEKEND' : 'WEEKDAY')
            && (rule.weekday === null || rule.weekday === weekday)
            && (rule.requiredSkillCode === null || rule.requiredSkillCode === shift.requiredSkillCode))
          : matchingRules;
        const professions = [...new Set(dailyRules.map((rule) => rule.profession))];
        if (professions.length !== 1) throw new BadRequestException('SOLVER_SHIFT_PROFESSION_AMBIGUOUS');
        return {
          id: shift.id, startsAt: shift.startsAt.toISOString(), endsAt: shift.endsAt.toISOString(), requiredCount: shift.requiredCount,
          profession: professions[0], skillCode: shift.requiredSkillCode,
          localDate: local.date, dayType, period: shiftPeriod ?? (local.hour >= 19 || local.hour < 7 ? 'NIGHT' : 'DAY'),
        };
      });
      const input = {
        schemaVersion: '2.0' as const,
        jobId: randomUUID(), tenantId, scheduleId, revisionId, rulesetVersionId: rulesetRow.id,
        rulesetSchemaVersion: rulesetRow.schemaVersion as 1 | 2, rulesetChecksum: rulesetRow.checksum,
        timezone: organization.timezone, seed: 0, timeLimitSeconds: 30,
        minimumRestMinutes: ruleset.snapshot.minimumRestMinutes,
        maximumWorkMinutesPerRolling7Days: ruleset.snapshot.maximumWorkMinutesPerRolling7Days,
        maximumConsecutiveShiftDays: ruleset.snapshot.maximumConsecutiveShiftDays,
        employees: employees.map((employee) => ({ id: employee.id, profession: employee.profession, skillCodes: employee.skills.map((skill) => skill.code), fte: Number(employee.fte), eligible: true })),
        shifts,
        approvedAbsences: leaves.map(({ employeeId, startsAt, endsAt }) => ({ employeeId, startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString() })),
        unavailablePeriods: availability.filter((row) => row.kind === 'UNAVAILABLE').map(({ employeeId, startsAt, endsAt }) => ({ employeeId, startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString() })),
        preferences: availability.filter((row) => row.kind === 'PREFERENCE' && row.preferenceCode && row.weight !== null)
          .map(({ employeeId, startsAt, endsAt, preferenceCode, weight }) => ({ employeeId, code: preferenceCode, startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString(), weight: weight! })),
        lockedAssignments: revision.shifts.flatMap((shift) => shift.assignments.filter((assignment) => assignment.source === 'MANUAL').map((assignment) => ({ employeeId: assignment.employeeId, shiftId: shift.id }))),
        historicalWorkload,
        fairnessWeights: { night: ruleset.snapshot.fairnessWeights.night, weekend: ruleset.snapshot.fairnessWeights.weekend, holiday: ruleset.snapshot.fairnessWeights.holiday ?? 0, preference: ruleset.snapshot.fairnessWeights.preference ?? 0 },
      };
      const built = buildSolverInputSnapshotV2(input);
      const context = { tenantId, jobId: built.payload.jobId, scheduleId, revisionId, snapshotHash: built.snapshotHash };
      const encrypted = encryptSnapshot(built.canonicalJson, key, keyId, context);
      const snapshot = await tx.solverInputSnapshot.create({ data: {
        jobId: built.payload.jobId, organizationId: tenantId, scheduleId, revisionId,
        sourceRevisionVersion: expectedVersion, rulesetVersionId: rulesetRow.id, snapshotHash: built.snapshotHash,
        encryptionKeyId: encrypted.encryptionKeyId, nonce: encrypted.nonce, authenticationTag: encrypted.authenticationTag,
        ciphertext: encrypted.ciphertext, expiresAt,
      } });
      const maxAttempts = parseBoundedInteger(process.env.GENERATION_JOB_MAX_ATTEMPTS ?? '3', 1, 10, 'GENERATION_JOB_MAX_ATTEMPTS_INVALID');
      const timeoutSeconds = parseBoundedInteger(process.env.GENERATION_JOB_TIMEOUT_SECONDS ?? '300', 1, 3600, 'GENERATION_JOB_TIMEOUT_INVALID');
      const changed = await tx.scheduleRevision.updateMany({
        where: { id: revisionId, scheduleId, organizationId: tenantId, status: 'DRAFT', version: expectedVersion },
        data: { status: 'GENERATING', version: { increment: 1 } },
      });
      if (changed.count !== 1) throw new ConflictException('SCHEDULE_REVISION_VERSION_CONFLICT');
      await tx.schedule.update({
        where: { id_organizationId: { id: scheduleId, organizationId: tenantId } },
        data: { status: 'GENERATING', version: { increment: 1 } },
      });
      await tx.generationJob.create({ data: {
        jobId: snapshot.jobId, organizationId: tenantId, scheduleId, revisionId, sourceRevisionVersion: expectedVersion,
        createdBy: audit.actorId, correlationId: audit.correlationId, requestId: audit.requestId, snapshotHash: snapshot.snapshotHash, idempotencyKey, maxAttempts, timeoutSeconds,
      } });
      await this.auditOutbox.append(tx, {
        eventId: audit.eventId, actorId: audit.actorId, organizationId: tenantId,
        action: 'schedule.solver.snapshot.created', eventType: 'generation.job.queued', aggregateType: 'ScheduleRevision', aggregateId: revisionId,
        correlationId: audit.correlationId, requestId: audit.requestId,
        payload: { jobId: snapshot.jobId, deliveryId: snapshot.jobId, tenantId, scheduleId, revisionId, snapshotHash: snapshot.snapshotHash, rulesetVersionId: rulesetRow.id, correlationId: audit.correlationId, requestId: audit.requestId },
      });
      return { jobId: snapshot.jobId, snapshotHash: snapshot.snapshotHash, expiresAt: snapshot.expiresAt, status: 'QUEUED' as const };
    }, { maxWait: 5_000, timeout: 20_000, isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
  }

  async getForWorker(jobId: string, snapshotHash: string): Promise<SolverInputV2 | SolverInputV3> {
    if (!/^sha256:[a-f0-9]{64}$/u.test(snapshotHash)) throw new NotFoundException('SOLVER_SNAPSHOT_NOT_FOUND');
    const now = new Date();
    const row = await this.db.solverInputSnapshot.findUnique({ where: { jobId } });
    if (!row || row.expiresAt <= now || row.snapshotHash !== snapshotHash) throw new NotFoundException('SOLVER_SNAPSHOT_NOT_FOUND');
    const keyId = process.env.SOLVER_SNAPSHOT_ENCRYPTION_KEY_ID ?? 'local-v1';
    if (row.encryptionKeyId !== keyId) throw new Error('SOLVER_SNAPSHOT_ENCRYPTION_KEY_UNAVAILABLE');
    const context = { tenantId: row.organizationId, jobId: row.jobId, scheduleId: row.scheduleId, revisionId: row.revisionId, snapshotHash: row.snapshotHash };
    const plaintext = decryptSnapshot(row, parseSnapshotEncryptionKey(process.env.SOLVER_SNAPSHOT_ENCRYPTION_KEY), context);
    let payload: unknown;
    try { payload = JSON.parse(plaintext); } catch { throw new Error('SOLVER_SNAPSHOT_PAYLOAD_INVALID'); }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('SOLVER_SNAPSHOT_PAYLOAD_INVALID');
    const { snapshotHash: embeddedHash, ...hashless } = payload as Record<string, unknown>;
    const expectedHash = `sha256:${createHash('sha256').update(canonicalizeJson(hashless), 'utf8').digest('hex')}`;
    if (embeddedHash !== row.snapshotHash || expectedHash !== row.snapshotHash) throw new Error('SOLVER_SNAPSHOT_HASH_MISMATCH');
    if (row.contractVersion === '3.0') {
      const verified = verifySolverInputSnapshotV3(payload, row.snapshotHash);
      if (verified.jobId !== row.jobId || verified.tenantId !== row.organizationId
        || verified.scheduleId !== row.scheduleId || verified.revisionId !== row.revisionId
        || verified.ruleProfileVersionId !== row.ruleProfileVersionId
        || verified.ruleProfileChecksum !== row.ruleProfileChecksum) {
        throw new Error('SOLVER_SNAPSHOT_IDENTITY_MISMATCH');
      }
      const profile = await this.db.ruleProfileVersion.findFirst({
        where: { id: row.ruleProfileVersionId!, organizationId: row.organizationId },
        select: { checksum: true, schemaVersion: true },
      });
      if (!profile || profile.schemaVersion !== 3 || profile.checksum !== verified.ruleProfileChecksum) {
        throw new Error('SOLVER_RULE_PROFILE_CHANGED');
      }
      return verified;
    }
    if (row.contractVersion !== '2.0') throw new Error('SOLVER_SNAPSHOT_CONTRACT_UNSUPPORTED');
    const verified = buildSolverInputSnapshotV2(hashless as never);
    if (verified.snapshotHash !== row.snapshotHash || verified.payload.tenantId !== row.organizationId || verified.payload.scheduleId !== row.scheduleId || verified.payload.revisionId !== row.revisionId || verified.payload.jobId !== row.jobId) {
      throw new Error('SOLVER_SNAPSHOT_IDENTITY_MISMATCH');
    }
    return verified.payload;
  }

  async deleteExpired(now: Date): Promise<number> {
    const result = await this.db.solverInputSnapshot.deleteMany({ where: { expiresAt: { lte: now } } });
    return result.count;
  }
}

function parseBoundedInteger(value: string, min: number, max: number, code: string): number {
  const parsed = Number(value);
  if (!/^\d+$/u.test(value) || !Number.isSafeInteger(parsed) || parsed < min || parsed > max) throw new Error(code);
  return parsed;
}

function localParts(date: Date, timezone: string): { date: string; hour: number; weekday: string } {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23', weekday: 'short' }).formatToParts(date);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  return { date: `${get('year')}-${get('month')}-${get('day')}`, hour: Number(get('hour')), weekday: get('weekday') };
}
