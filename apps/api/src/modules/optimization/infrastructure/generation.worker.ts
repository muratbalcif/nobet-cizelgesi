import { Injectable, OnModuleDestroy, OnModuleInit, Inject } from '@nestjs/common';
import { writeStructuredLog } from '../../../shared/observability/structured-log';
import { observabilityMetrics } from '../../../shared/observability/observability-metrics';
import { Job, Worker } from 'bullmq';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { ChildProcess } from 'node:child_process';
import { Prisma, GenerationJob } from '@prisma/client';
import { PrismaService } from '../../../shared/database/prisma.service';
import { AUDIT_OUTBOX_WRITER, AuditOutboxWriter } from '../../audit/application/audit-outbox.port';
import { validateSolverOutputV2 } from '../domain/solver-contract-v2';
import { validateIndependentSolverResult, IndependentValidationAttestation } from '../domain/independent-solver-result-validator';
import { verifyRuleSetVersion } from '../../policies/domain/rule-set-policy';
import { SolverInputV2 } from '../domain/solver-contract-v2';
import { SolverInputV3, validateSolverOutputV3 } from '../domain/solver-contract-v3';
import { createGenericWorkerRequest, verifyGenericWorkerResponse } from '../domain/solver-worker-contract-v2';
import { GenerationQueueMessage, GENERATION_QUEUE_NAME } from '../application/generation-queue.port';
import { generationRetryDelayMs } from '../domain/generation-job';
import { SolverSnapshotStore, SOLVER_SNAPSHOT_STORE } from '../application/solver-snapshot.port';
import { redisConnection } from './bullmq-generation-queue';
import { createSolverWorkerRequest, validateSolverWorkerResponse } from '../domain/solver-worker-contract';
import { safeSolverStderrSummary, solverSubprocessEnvironment } from './solver-process-policy';

@Injectable()
export class GenerationWorker implements OnModuleInit, OnModuleDestroy {
  private worker?: Worker<GenerationQueueMessage>;
  private readonly activeChildren = new Set<ChildProcess>();

  constructor(private readonly db: PrismaService,
    @Inject(SOLVER_SNAPSHOT_STORE) private readonly snapshots: SolverSnapshotStore,
    @Inject(AUDIT_OUTBOX_WRITER) private readonly auditOutbox: AuditOutboxWriter) {}

  isReady(): boolean {
    return process.env.GENERATION_WORKER_ENABLED !== 'true' || Boolean(this.worker);
  }

  onModuleInit(): void {
    if (process.env.GENERATION_WORKER_ENABLED !== 'true') return;
    const concurrency = boundedInteger(process.env.GENERATION_WORKER_CONCURRENCY ?? '2', 1, 10);
    this.worker = new Worker<GenerationQueueMessage>(GENERATION_QUEUE_NAME, (job) => this.process(job), {
      connection: redisConnection(), concurrency, lockDuration: 30_000,
    });
    writeStructuredLog('info', 'generation.worker.ready', { outcome: 'running' });
    this.worker.on('failed', (job, error) => writeStructuredLog('warn', 'generation.worker.job_failed', { jobId: job?.data.jobId, requestId: job?.data.requestId, correlationId: job?.data.correlationId, errorCode: safeErrorCode(error) }));
    this.worker.on('error', () => writeStructuredLog('error', 'generation.worker.connection_failed', { errorCode: 'REDIS_WORKER_ERROR' }));
  }

  async onModuleDestroy(): Promise<void> {
    for (const child of this.activeChildren) {
      signalProcessTree(child, 'SIGTERM');
      if (child.pid) setTimeout(() => { if (this.activeChildren.has(child)) signalProcessTree(child, 'SIGKILL'); }, 2_000).unref();
    }
    await this.worker?.close();
  }

  private async process(queueJob: Job<GenerationQueueMessage>): Promise<void> {
    const message = queueJob.data;
    if (!isMessage(message)) throw new Error('GENERATION_QUEUE_PAYLOAD_INVALID');
    const row = await this.db.generationJob.findFirst({ where: { jobId: message.jobId, organizationId: message.tenantId,
      revisionId: message.revisionId, snapshotHash: message.snapshotHash } });
    if (!row) {
      writeStructuredLog('error', 'generation.worker.job_not_found', { jobId: message.jobId, requestId: message.requestId, correlationId: message.correlationId, errorCode: 'GENERATION_JOB_NOT_FOUND' });
      return;
    }
    if (row.status === 'CANCELLED' || row.status === 'COMPLETED') return;
    if (row.status !== 'QUEUED') {
      writeStructuredLog('warn', 'generation.worker.job_skipped', { jobId: row.jobId, requestId: row.requestId ?? message.requestId, correlationId: row.correlationId ?? message.correlationId, status: row.status, errorCode: 'GENERATION_JOB_NOT_QUEUED' });
      return;
    }
    const started = await this.db.generationJob.updateMany({
      where: { jobId: row.jobId, organizationId: row.organizationId, snapshotHash: row.snapshotHash, status: 'QUEUED', attempts: { lt: row.maxAttempts },
        revision: { is: { scheduleId: row.scheduleId, organizationId: row.organizationId, status: 'GENERATING', version: row.sourceRevisionVersion + 1 } } },
      data: { status: 'RUNNING', progress: 1, attempts: { increment: 1 }, startedAt: new Date(), errorCode: null },
    });
    if (started.count !== 1) {
      await this.markStaleOrExhausted(row);
      const latest = await this.db.generationJob.findFirst({ where: { jobId: row.jobId, organizationId: row.organizationId },
        include: { revision: { select: { status: true, version: true } } } });
      writeStructuredLog('error', 'generation.worker.start_rejected', { jobId: row.jobId, requestId: row.requestId ?? message.requestId, correlationId: row.correlationId ?? message.correlationId,
        observedStatus: latest?.status ?? 'MISSING', revisionStatus: latest?.revision.status ?? 'MISSING',
        revisionVersion: latest?.revision.version ?? null, expectedRevisionVersion: row.sourceRevisionVersion + 1,
        errorCode: latest?.errorCode ?? 'GENERATION_START_PRECONDITION_FAILED' });
      return;
    }
    const queueDelaySeconds = Math.max(0, (Date.now() - Number(queueJob.timestamp ?? row.createdAt.getTime())) / 1000);
    observabilityMetrics.observeGeneration({ outcome: 'running', queueDelaySeconds });
    writeStructuredLog('info', 'generation.worker.started', { jobId: row.jobId, requestId: row.requestId ?? message.requestId, correlationId: row.correlationId ?? message.correlationId, attempt: row.attempts + 1, timeoutSeconds: row.timeoutSeconds, queueDelayMs: queueDelaySeconds * 1000 });
    const attempt = row.attempts + 1;
    let solverDurationSeconds = 0;
    let solverStartedAt = 0;
    try {
      const input = await this.snapshots.getForWorker(row.jobId, row.snapshotHash);
      if ((input.schemaVersion === '3.0') !== (row.contractVersion === '3.0')) throw new Error('SOLVER_CONTRACT_VERSION_MISMATCH');
      if (input.schemaVersion === '3.0' && process.env.GP05_GENERIC_SOLVER_ENABLED !== 'true') throw new Error('SOLVER_V3_NOT_ENABLED');
      const progressed = await this.db.generationJob.updateMany({ where: { jobId: row.jobId, status: 'RUNNING' }, data: { progress: 10 } });
      if (progressed.count !== 1) return;
      const correlationId = row.correlationId ?? `generation:${row.jobId}`;
      solverStartedAt = Date.now();
      const raw = await this.runSolver(input, row.timeoutSeconds, row.jobId, correlationId, row.requestId ?? message.requestId);
      solverDurationSeconds = (Date.now() - solverStartedAt) / 1000;
      if (raw === null) { observabilityMetrics.observeGeneration({ outcome: 'cancelled' }); return; }
      const result = input.schemaVersion === '3.0'
        ? verifyGenericWorkerResponse(raw, correlationId, input)
        : validateSolverWorkerResponse(raw, correlationId, input);
      if (result.status === 'INVALID_INPUT') throw new Error('SOLVER_INVALID_INPUT');
      if (result.status === 'ENGINE_ERROR') throw new Error('ENGINE_ERROR');
      let attestation: IndependentValidationAttestation | undefined;
      if (result.status === 'OPTIMAL' || result.status === 'FEASIBLE') attestation = input.schemaVersion === '3.0'
        ? await this.validateGenericHardRules(row, result, input)
        : await this.validateHardRules(row, result, input);
      await this.complete(row, result, attestation);
      observabilityMetrics.observeGeneration({ outcome: 'completed', solverDurationSeconds });
      writeStructuredLog('info', 'generation.worker.completed', { jobId: row.jobId, requestId: row.requestId ?? message.requestId, correlationId, outcome: 'completed', solverDurationMs: solverDurationSeconds * 1000 });
    } catch (error) {
      if (solverStartedAt && !solverDurationSeconds) solverDurationSeconds = (Date.now() - solverStartedAt) / 1000;
      const code = safeErrorCode(error);
      const retry = await this.failAttempt(row, attempt, code);
      observabilityMetrics.observeGeneration({ outcome: 'failed', errorCode: code, ...(solverDurationSeconds ? { solverDurationSeconds } : {}) });
      if (!retry) observabilityMetrics.observeGeneration({ outcome: 'dead_letter', errorCode: code });
      if (solverDurationSeconds) writeStructuredLog('info', 'generation.worker.solver_duration', { jobId: row.jobId, requestId: row.requestId ?? message.requestId, correlationId: row.correlationId ?? message.correlationId, solverDurationMs: solverDurationSeconds * 1000, outcome: 'failed' });
      writeStructuredLog(retry ? 'warn' : 'error', retry ? 'generation.worker.attempt_failed' : 'generation.worker.dead_letter', { jobId: row.jobId, requestId: row.requestId ?? message.requestId, correlationId: row.correlationId ?? message.correlationId, attempt, retry, outcome: retry ? 'retry' : 'dead_letter', errorCode: code });
      if (retry) throw new Error(code);
    }
  }

  private async complete(row: GenerationJob, result: Record<string, unknown> & { status: string }, attestation?: IndependentValidationAttestation): Promise<void> {
    await this.db.$transaction(async (tx) => {
      const current = await tx.generationJob.findFirst({ where: { jobId: row.jobId, organizationId: row.organizationId }, include: { revision: { select: { status: true, version: true } } } });
      if (!current || current.status === 'CANCELLED') return;
      if (current.status !== 'RUNNING' || current.snapshotHash !== row.snapshotHash || current.revision.status !== 'GENERATING'
        || current.revision.version !== current.sourceRevisionVersion + 1) {
        const stale = await tx.generationJob.updateMany({ where: { jobId: row.jobId, organizationId: row.organizationId, status: 'RUNNING' },
          data: { status: 'FAILED', errorCode: 'STALE_REVISION', completedAt: new Date() } });
        if (stale.count) await this.auditOutbox.append(tx, { eventId: randomUUID(), actorId: row.createdBy, organizationId: row.organizationId,
          action: 'schedule.generation.stale', eventType: 'generation.job.failed', aggregateType: 'GenerationJob', aggregateId: row.jobId,
          correlationId: row.correlationId ?? `generation:${row.jobId}`, requestId: row.requestId ?? row.jobId,
          payload: { jobId: row.jobId, scheduleId: row.scheduleId, revisionId: row.revisionId, snapshotHash: row.snapshotHash, errorCode: 'STALE_REVISION' } });
        return;
      }
      const changed = await tx.generationJob.updateMany({ where: { jobId: row.jobId, organizationId: row.organizationId, status: 'RUNNING', snapshotHash: row.snapshotHash,
        revision: { is: { scheduleId: row.scheduleId, organizationId: row.organizationId, status: 'GENERATING', version: row.sourceRevisionVersion + 1 } } },
      data: { status: 'COMPLETED', progress: 100, result: { ...result, independentValidation: attestation ?? null } as Prisma.InputJsonValue, errorCode: null, completedAt: new Date() } });
      if (!changed.count) return;
      if (result.status !== 'OPTIMAL' && result.status !== 'FEASIBLE') {
        const reopened = await tx.scheduleRevision.updateMany({ where: { id: row.revisionId, scheduleId: row.scheduleId,
          organizationId: row.organizationId, status: 'GENERATING', version: current.sourceRevisionVersion + 1 }, data: { status: 'DRAFT', version: { increment: 1 } } });
        if (reopened.count) await tx.schedule.updateMany({ where: { id: row.scheduleId, organizationId: row.organizationId, status: 'GENERATING' }, data: { status: 'DRAFT', version: { increment: 1 } } });
      }
      await this.auditOutbox.append(tx, { eventId: randomUUID(), actorId: row.createdBy, organizationId: row.organizationId,
        action: 'schedule.generation.completed', eventType: 'generation.job.completed', aggregateType: 'GenerationJob', aggregateId: row.jobId,
        correlationId: row.correlationId ?? `generation:${row.jobId}`, requestId: row.requestId ?? row.jobId,
        payload: { jobId: row.jobId, scheduleId: row.scheduleId, revisionId: row.revisionId, snapshotHash: row.snapshotHash, solverStatus: result.status } });
    });
  }

  private async failAttempt(row: GenerationJob, attempt: number, code: string): Promise<boolean> {
    return this.db.$transaction(async (tx) => {
      const current = await tx.generationJob.findFirst({ where: { jobId: row.jobId, organizationId: row.organizationId } });
      if (!current || current.status === 'CANCELLED') return false;
      const retry = attempt < current.maxAttempts;
      const changed = await tx.generationJob.updateMany({ where: { jobId: row.jobId, status: 'RUNNING', snapshotHash: row.snapshotHash },
        data: { status: retry ? 'QUEUED' : 'FAILED', progress: retry ? 0 : current.progress, errorCode: code, ...(retry ? {} : { completedAt: new Date() }) } });
      if (!changed.count) return false;
      if (retry) {
        const deliveryId = `${row.jobId}-retry-${attempt}`;
        await this.auditOutbox.append(tx, { eventId: randomUUID(), actorId: row.createdBy, organizationId: row.organizationId,
          action: 'schedule.generation.retry_queued', eventType: 'generation.job.queued', aggregateType: 'GenerationJob', aggregateId: row.jobId,
          correlationId: row.correlationId ?? `generation:${row.jobId}`, requestId: row.requestId ?? row.jobId,
          payload: { jobId: row.jobId, deliveryId, tenantId: row.organizationId, scheduleId: row.scheduleId, revisionId: row.revisionId, snapshotHash: row.snapshotHash, correlationId: row.correlationId ?? `generation:${row.jobId}`, requestId: row.requestId ?? row.jobId },
          availableAt: new Date(Date.now() + generationRetryDelayMs(attempt)) });
      } else {
        const reopened = await tx.scheduleRevision.updateMany({
          where: { id: row.revisionId, scheduleId: row.scheduleId, organizationId: row.organizationId, status: 'GENERATING', version: current.sourceRevisionVersion + 1 },
          data: { status: 'DRAFT', version: { increment: 1 } },
        });
        if (reopened.count === 1) {
          await tx.schedule.updateMany({ where: { id: row.scheduleId, organizationId: row.organizationId, status: 'GENERATING' }, data: { status: 'DRAFT', version: { increment: 1 } } });
        }
        await this.auditOutbox.append(tx, { eventId: randomUUID(), actorId: row.createdBy, organizationId: row.organizationId,
          action: 'schedule.generation.failed', eventType: 'generation.job.failed', aggregateType: 'GenerationJob', aggregateId: row.jobId,
          correlationId: row.correlationId ?? `generation:${row.jobId}`, requestId: row.requestId ?? row.jobId,
          payload: { jobId: row.jobId, scheduleId: row.scheduleId, revisionId: row.revisionId, snapshotHash: row.snapshotHash, errorCode: code } });
      }
      return retry;
    });
  }

  private async markStaleOrExhausted(row: GenerationJob): Promise<void> {
    const current = await this.db.generationJob.findFirst({ where: { jobId: row.jobId, organizationId: row.organizationId }, include: { revision: { select: { status: true, version: true } } } });
    if (!current || current.status === 'CANCELLED' || current.status === 'COMPLETED') return;
    const stale = current.revision.status !== 'GENERATING' || current.revision.version !== current.sourceRevisionVersion + 1;
    const code = stale ? 'STALE_REVISION' : 'GENERATION_ATTEMPTS_EXHAUSTED';
    observabilityMetrics.observeGeneration({ outcome: 'dead_letter', errorCode: code });
    writeStructuredLog('error', 'generation.worker.dead_letter', { jobId: row.jobId, requestId: row.requestId ?? row.jobId, correlationId: row.correlationId ?? `generation:${row.jobId}`, outcome: 'dead_letter', errorCode: code });
    await this.db.$transaction(async (tx) => {
      const changed = await tx.generationJob.updateMany({ where: { jobId: row.jobId, organizationId: row.organizationId, status: 'QUEUED' },
        data: { status: 'FAILED', errorCode: code, completedAt: new Date() } });
      if (!changed.count) return;
      if (!stale) {
        const reopened = await tx.scheduleRevision.updateMany({ where: { id: row.revisionId, scheduleId: row.scheduleId,
          organizationId: row.organizationId, status: 'GENERATING', version: current.sourceRevisionVersion + 1 }, data: { status: 'DRAFT', version: { increment: 1 } } });
        if (reopened.count) await tx.schedule.updateMany({ where: { id: row.scheduleId, organizationId: row.organizationId, status: 'GENERATING' }, data: { status: 'DRAFT', version: { increment: 1 } } });
      }
      await this.auditOutbox.append(tx, { eventId: randomUUID(), actorId: row.createdBy, organizationId: row.organizationId,
        action: `schedule.generation.${stale ? 'stale' : 'attempts_exhausted'}`, eventType: 'generation.job.failed', aggregateType: 'GenerationJob', aggregateId: row.jobId,
        correlationId: row.correlationId ?? `generation:${row.jobId}`, requestId: row.requestId ?? row.jobId,
        payload: { jobId: row.jobId, scheduleId: row.scheduleId, revisionId: row.revisionId, snapshotHash: row.snapshotHash, errorCode: code } });
    });
  }

  private async validateGenericHardRules(
    row:GenerationJob,result:Record<string,unknown> & {status:string},input:SolverInputV3,
  ):Promise<IndependentValidationAttestation> {
    if(row.organizationId!==input.tenantId||row.scheduleId!==input.scheduleId
      ||row.revisionId!==input.revisionId||row.jobId!==input.jobId
      ||row.snapshotHash!==input.snapshotHash||row.ruleProfileVersionId!==input.ruleProfileVersionId)
      throw new Error('SOLVER_V3_TENANT_IDENTITY_CHANGED');
    validateSolverOutputV3(result,input);
    const [profile,revision,employees,shifts]=await Promise.all([
      this.db.ruleProfileVersion.findFirst({where:{id:input.ruleProfileVersionId,organizationId:row.organizationId},
        select:{checksum:true,schemaVersion:true}}),
      this.db.scheduleRevision.findFirst({where:{id:row.revisionId,scheduleId:row.scheduleId,
        organizationId:row.organizationId,status:'GENERATING',version:row.sourceRevisionVersion+1},
        select:{ruleProfileVersionId:true}}),
      this.db.employee.findMany({where:{organizationId:row.organizationId,
        id:{in:input.employees.map(e=>e.id)}},
        include:{jobCategory:{select:{code:true,active:true}},skills:{select:{code:true}}}}),
      this.db.shiftInstance.findMany({where:{organizationId:row.organizationId,
        scheduleId:row.scheduleId,revisionId:row.revisionId},
        include:{jobCategory:{select:{code:true,active:true}}}}),
    ]);
    if(!profile||profile.schemaVersion!==3||profile.checksum!==input.ruleProfileChecksum
      ||revision?.ruleProfileVersionId!==input.ruleProfileVersionId)
      throw new Error('SOLVER_V3_PROFILE_CHANGED');
    if(employees.length!==input.employees.length||input.employees.some(e=>{
      const current=employees.find(row=>row.id===e.id);
      return !current||current.active!==e.eligible||!current.jobCategory?.active
        ||current.jobCategory.code!==e.jobCategoryCode
        ||current.skills.length!==e.skillCodes.length
        ||current.skills.some(skill=>!e.skillCodes.includes(skill.code));
    }))throw new Error('SOLVER_V3_EMPLOYEE_CHANGED');
    if(shifts.length!==input.shifts.length||input.shifts.some(candidate=>{
      const actual=shifts.find(s=>s.id===candidate.id);
      return !actual||!actual.jobCategory?.active
        ||actual.jobCategory.code!==candidate.jobCategoryCode
        ||actual.startsAt.toISOString()!==candidate.startsAt
        ||actual.endsAt.toISOString()!==candidate.endsAt
        ||actual.requiredCount!==candidate.requiredCount;
    }))throw new Error('SOLVER_V3_SHIFT_CHANGED');
    const start=new Date(Math.min(...input.shifts.map(x=>Date.parse(x.startsAt))));
    const end=new Date(Math.max(...input.shifts.map(x=>Date.parse(x.endsAt))));
    const ids=input.employees.map(x=>x.id);
    const leaves=await this.db.leaveRequest.findMany({where:{organizationId:row.organizationId,status:'APPROVED',
      employeeId:{in:ids},startsAt:{lt:end},endsAt:{gt:start}},select:{employeeId:true,startsAt:true,endsAt:true}});
    const unavailable=await this.db.availability.findMany({where:{organizationId:row.organizationId,kind:'UNAVAILABLE',
      employeeId:{in:ids},startsAt:{lt:end},endsAt:{gt:start}},select:{employeeId:true,startsAt:true,endsAt:true}});
    const normalize=(items:readonly {employeeId:string;startsAt:Date|string;endsAt:Date|string}[])=>
      items.map(x=>x.employeeId+':'+new Date(x.startsAt).toISOString()+':'+new Date(x.endsAt).toISOString()).sort().join('|');
    if(normalize(leaves)!==normalize(input.approvedAbsences)
      ||normalize(unavailable)!==normalize(input.unavailablePeriods))
      throw new Error('SOLVER_V3_SOURCE_ABSENCE_CHANGED');
    const pending=await this.db.temporaryStaffingRequest.count({where:{organizationId:row.organizationId,
      status:{in:['UNVERIFIED_EXTERNAL','MANUALLY_CONFIRMED']},
      startsAt:{lt:end},endsAt:{gt:start}}});
    if(pending>0)throw new Error('SOLVER_V3_EXTERNAL_STAFF_NOT_VERIFIED');
    const previous=await this.db.assignment.findMany({where:{organizationId:row.organizationId,
      employeeId:{in:ids},revision:{organizationId:row.organizationId,status:'PUBLISHED'},
      shift:{startsAt:{lt:new Date(end.getTime()+input.minimumRestMinutes*60000)},
        endsAt:{gt:new Date(start.getTime()-input.minimumRestMinutes*60000)}}},
      select:{employeeId:true,shift:{select:{startsAt:true,endsAt:true}}}});
    for(const assignment of result.assignments as {employeeId:string;shiftId:string}[]){
      const current=input.shifts.find(s=>s.id===assignment.shiftId)!;
      const from=Date.parse(current.startsAt),until=Date.parse(current.endsAt);
      for(const prior of previous.filter(p=>p.employeeId===assignment.employeeId)){
        const first=prior.shift.startsAt.getTime(),last=prior.shift.endsAt.getTime();
        const gap=first>=until?first-until:from>=last?from-last:-1;
        if(gap<input.minimumRestMinutes*60000)
          throw new Error('SOLVER_V3_PUBLISHED_REST_CONFLICT');
      }
    }
    return {valid:true,validatorVersion:'3',verifiedAt:new Date().toISOString(),
      crossUnitTemporaryStaffing:'NOT_PRESENT',warnings:[],violations:[]};
  }

  private async validateHardRules(row: GenerationJob, result: Record<string, unknown> & { status: string }, input: SolverInputV2): Promise<IndependentValidationAttestation> {
    if (row.organizationId !== input.tenantId || row.jobId !== input.jobId || row.scheduleId !== input.scheduleId
      || row.revisionId !== input.revisionId || row.snapshotHash !== input.snapshotHash) throw new Error('SOLVER_RESULT_REVISION_MISMATCH');
    const [version, revision, employees, shifts] = await Promise.all([
      this.db.ruleSetVersion.findFirst({ where: { id: input.rulesetVersionId, organizationId: row.organizationId }, select: { schemaVersion: true, checksum: true, snapshot: true } }),
      this.db.scheduleRevision.findFirst({ where: { id: row.revisionId, scheduleId: row.scheduleId, organizationId: row.organizationId, status: 'GENERATING', version: row.sourceRevisionVersion + 1 }, select: { rulesetVersionId: true, startDate: true, endDate: true } }),
      this.db.employee.findMany({ where: { organizationId: row.organizationId, id: { in: (input.employees as Array<{ id: string }>).map(({ id }) => id) } }, include: { skills: { select: { code: true } } } }),
      this.db.shiftInstance.findMany({ where: { organizationId: row.organizationId, scheduleId: row.scheduleId, revisionId: row.revisionId }, select: { id: true, shiftTypeId: true, startsAt: true, endsAt: true, requiredCount: true, requiredSkillCode: true } }),
    ]);
    if (!version || version.checksum !== input.rulesetChecksum || revision?.rulesetVersionId !== input.rulesetVersionId) throw new Error('SOLVER_RULESET_SNAPSHOT_MISMATCH');
    const policy = verifyRuleSetVersion({ schemaVersion: version.schemaVersion, checksum: version.checksum, snapshot: version.snapshot });
    const inputEmployees = input.employees as Array<{ id: string; profession: string; skillCodes: string[]; eligible: boolean }>;
    if (employees.length !== inputEmployees.length || inputEmployees.some((candidate) => {
      const current = employees.find(({ id }) => id === candidate.id);
      return !current || current.profession !== candidate.profession || current.active !== candidate.eligible
        || current.skills.length !== candidate.skillCodes.length || current.skills.some(({ code }) => !candidate.skillCodes.includes(code));
    })) throw new Error('SOLVER_SOURCE_EMPLOYEE_CHANGED');
    const inputShifts = input.shifts as Array<{ id: string; startsAt: string; endsAt: string; requiredCount: number; skillCode: string | null }>;
    if (shifts.length !== inputShifts.length || inputShifts.some((candidate) => {
      const current = shifts.find(({ id }) => id === candidate.id);
      return !current || current.startsAt.toISOString() !== candidate.startsAt || current.endsAt.toISOString() !== candidate.endsAt
        || current.requiredCount !== candidate.requiredCount || current.requiredSkillCode !== candidate.skillCode;
    })) throw new Error('SOLVER_SOURCE_SHIFT_CHANGED');
    const currentNeedRules = await this.db.shiftNeedRule.findMany({ where: { organizationId: row.organizationId, active: true,
      shiftTypeId: { in: shifts.map(({ shiftTypeId }) => shiftTypeId) } }, select: { shiftTypeId: true, dayType: true, weekday: true, profession: true, requiredSkillCode: true } });
    for (const candidate of inputShifts) {
      const currentShift = shifts.find(({ id }) => id === candidate.id)!;
      const snapshotShift = candidate as typeof candidate & { localDate: string; dayType: 'WEEKDAY' | 'WEEKEND' | 'HOLIDAY'; profession: string };
      const weekday = new Date(`${snapshotShift.localDate}T00:00:00.000Z`).getUTCDay();
      const matching = (dayType: 'WEEKDAY' | 'WEEKEND' | 'HOLIDAY') => currentNeedRules.filter((rule) => rule.shiftTypeId === currentShift.shiftTypeId
        && rule.dayType === dayType && (rule.weekday === null || rule.weekday === weekday)
        && (rule.requiredSkillCode === null || rule.requiredSkillCode === candidate.skillCode));
      let rules = matching(snapshotShift.dayType);
      if (snapshotShift.dayType === 'HOLIDAY' && rules.length === 0) rules = matching(weekday === 0 || weekday === 6 ? 'WEEKEND' : 'WEEKDAY');
      const professions = [...new Set(rules.map(({ profession }) => profession))];
      if (professions.length !== 1 || professions[0] !== snapshotShift.profession) throw new Error('SOLVER_SOURCE_SHIFT_RULE_CHANGED');
    }

    const employeeIds = inputEmployees.map(({ id }) => id);
    if (!revision) throw new Error('SOLVER_RESULT_REVISION_MISMATCH');
    const revisionEndExclusive = new Date(revision.endDate.getTime());
    revisionEndExclusive.setUTCDate(revisionEndExclusive.getUTCDate() + 1);
    const [currentLeaves, currentUnavailable] = await Promise.all([
      this.db.leaveRequest.findMany({ where: { organizationId: row.organizationId, employeeId: { in: employeeIds }, status: 'APPROVED', startsAt: { lt: revisionEndExclusive }, endsAt: { gt: revision.startDate } }, select: { employeeId: true, startsAt: true, endsAt: true } }),
      this.db.availability.findMany({ where: { organizationId: row.organizationId, employeeId: { in: employeeIds }, kind: 'UNAVAILABLE', startsAt: { lt: revisionEndExclusive }, endsAt: { gt: revision.startDate } }, select: { employeeId: true, startsAt: true, endsAt: true } }),
    ]);
    const periodKey = (period: { employeeId: string; startsAt: Date | string; endsAt: Date | string }) => `${period.employeeId}:${new Date(period.startsAt).toISOString()}:${new Date(period.endsAt).toISOString()}`;
    const sortedKeys = (rows: readonly { employeeId: string; startsAt: Date | string; endsAt: Date | string }[]) => rows.map(periodKey).sort();
    if (JSON.stringify(sortedKeys(currentLeaves)) !== JSON.stringify(sortedKeys(input.approvedAbsences as Array<{ employeeId: string; startsAt: string; endsAt: string }>))) throw new Error('SOLVER_SOURCE_LEAVE_CHANGED');
    if (JSON.stringify(sortedKeys(currentUnavailable)) !== JSON.stringify(sortedKeys(input.unavailablePeriods as Array<{ employeeId: string; startsAt: string; endsAt: string }>))) throw new Error('SOLVER_SOURCE_AVAILABILITY_CHANGED');
    const starts = inputShifts.map(({ startsAt }) => new Date(startsAt).getTime());
    const ends = inputShifts.map(({ endsAt }) => new Date(endsAt).getTime());
    const minimum = Math.min(...starts); const maximum = Math.max(...ends);
    const publishedRows = starts.length ? await this.db.assignment.findMany({
      where: { organizationId: row.organizationId, employeeId: { in: employeeIds }, revision: { organizationId: row.organizationId, status: 'PUBLISHED' },
        shift: { startsAt: { lt: new Date(maximum + input.minimumRestMinutes * 60_000) }, endsAt: { gt: new Date(minimum - 7 * 24 * 60 * 60_000) } } },
      select: { employeeId: true, shift: { select: { startsAt: true, endsAt: true } } },
    }) : [];
    const publishedDuties = publishedRows.map(({ employeeId, shift }) => ({ employeeId, startsAt: shift.startsAt, endsAt: shift.endsAt,
      localDate: dateInTimezone(shift.startsAt, input.timezone) }));
    const temporaryStaffing = starts.length ? await this.db.temporaryStaffingRequest.count({ where: { organizationId: row.organizationId,
      status: { in: ['UNVERIFIED_EXTERNAL', 'MANUALLY_CONFIRMED'] }, startsAt: { lt: new Date(maximum) }, endsAt: { gt: new Date(minimum) } } }) : 0;
    return validateIndependentSolverResult(result, input, {
      minimumRestMinutes: input.minimumRestMinutes,
      maximumWorkMinutesPerRolling7Days: input.maximumWorkMinutesPerRolling7Days,
      maximumConsecutiveShiftDays: input.maximumConsecutiveShiftDays,
      fairnessWeights: input.fairnessWeights,
      requiredQualifications: policy.snapshot.requiredQualifications,
    }, { jobId: row.jobId, tenantId: row.organizationId, scheduleId: row.scheduleId, revisionId: row.revisionId,
      snapshotHash: row.snapshotHash, rulesetVersionId: input.rulesetVersionId }, { publishedDuties, hasUnverifiedTemporaryStaffing: temporaryStaffing > 0 });
  }

  private async runSolver(input: SolverInputV2 | SolverInputV3, timeoutSeconds: number, jobId: string, correlationId: string, requestId: string): Promise<unknown> {
    const configured = process.env.SOLVER_PYTHON_BIN;
    const rootFromCwd = existsSync(resolve(process.cwd(), 'apps/solver/solver.py')) ? process.cwd() : resolve(process.cwd(), '../..');
    const localPython = resolve(rootFromCwd, 'apps/solver/.venv/bin/python');
    const binary = configured || (existsSync(localPython) ? localPython : 'python3');
    const configuredScript = process.env.SOLVER_SCRIPT_PATH ?? 'apps/solver/solver.py';
    const script = resolve(rootFromCwd, input.schemaVersion === '3.0' ? 'apps/solver/generic_solver_v3.py' : configuredScript);
    const env = solverSubprocessEnvironment(timeoutSeconds);
    const protocolRequest = input.schemaVersion === '3.0' ? createGenericWorkerRequest(correlationId, input) : createSolverWorkerRequest(correlationId, input);
    return new Promise((resolvePromise, reject) => {
      const child = spawn(binary, [script], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, detached: process.platform !== 'win32', env });
      this.activeChildren.add(child);
      const stdout: Buffer[] = [];
      const stderr: Buffer[] = [];
      let outputBytes = 0;
      let stderrBytes = 0;
      let capturedStderrBytes = 0;
      let cancelled = false;
      let timedOut = false;
      let settled = false;
      let killTimer: NodeJS.Timeout | undefined;
      const terminate = () => {
        signalProcessTree(child, 'SIGTERM');
        if (!killTimer) killTimer = setTimeout(() => signalProcessTree(child, 'SIGKILL'), 2_000);
      };
      const timeout = setTimeout(() => { timedOut = true; terminate(); }, timeoutSeconds * 1000);
      const cancelCheck = setInterval(() => {
        void this.db.generationJob.findFirst({ where: { jobId }, select: { status: true } }).then((current) => {
          if (current?.status === 'CANCELLED') { cancelled = true; terminate(); }
        }).catch(() => undefined);
      }, 1000);
      const cleanup = () => {
        clearTimeout(timeout); clearInterval(cancelCheck);
        if (killTimer) clearTimeout(killTimer);
        this.activeChildren.delete(child);
      };
      child.stdout.on('data', (chunk: Buffer) => { outputBytes += chunk.length; if (outputBytes <= 8_000_000) stdout.push(chunk); else terminate(); });
      child.stderr.on('data', (chunk: Buffer) => {
        stderrBytes += chunk.length;
        if (capturedStderrBytes < 16_000) {
          const captured = chunk.subarray(0, 16_000 - capturedStderrBytes);
          stderr.push(captured);
          capturedStderrBytes += captured.length;
        }
      });
      child.once('error', () => { if (!settled) { settled = true; reject(new Error('SOLVER_PROCESS_START_FAILED')); } });
      child.once('close', (code) => {
        cleanup();
        const stderrSummary = safeSolverStderrSummary(Buffer.concat(stderr));
        if (stderrBytes > 0) writeStructuredLog('warn', 'generation.worker.solver_stderr', { jobId, requestId, correlationId, bytes: stderrBytes, capturedBytes: stderrSummary.bytes, stderrSha256: stderrSummary.sha256 });
        if (settled) return;
        settled = true;
        if (cancelled) return resolvePromise(null);
        if (timedOut) return reject(new Error('SOLVER_TIMEOUT'));
        if (outputBytes > 8_000_000) return reject(new Error('SOLVER_OUTPUT_TOO_LARGE'));
        let parsed: unknown;
        try { parsed = JSON.parse(Buffer.concat(stdout).toString('utf8')); }
        catch { return reject(new Error(code === 0 ? 'SOLVER_OUTPUT_INVALID_JSON' : stderrBytes ? 'SOLVER_PROCESS_FAILED' : 'SOLVER_PROCESS_EXITED')); }
        if (parsed && typeof parsed === 'object' && 'error' in parsed) {
          const failure = (parsed as { error?: { code?: unknown } }).error;
          if (failure && typeof failure.code === 'string' && /^[A-Z0-9_]{1,64}$/u.test(failure.code)) return reject(new Error(failure.code));
        }
        const output = parsed && typeof parsed === 'object' && 'output' in parsed ? (parsed as { output?: { status?: unknown } }).output : undefined;
        const status = output?.status;
        if (code !== 0 && status !== 'INVALID_INPUT' && status !== 'ENGINE_ERROR') return reject(new Error(stderrBytes ? 'SOLVER_PROCESS_FAILED' : 'SOLVER_PROCESS_EXITED'));
        resolvePromise(parsed);
      });
      child.stdin.end(JSON.stringify(protocolRequest));
    }).then(async (result) => {
      const state = await this.db.generationJob.findFirst({ where: { jobId }, select: { status: true } });
      if (state?.status === 'CANCELLED') return null;
      return result;
    });
  }
}

function isMessage(value: unknown): value is GenerationQueueMessage {
  if (!value || typeof value !== 'object') return false;
  const message = value as Record<string, unknown>;
  return ['jobId', 'deliveryId', 'tenantId', 'revisionId', 'requestId', 'correlationId'].every((key) => typeof message[key] === 'string')
    && typeof message.snapshotHash === 'string' && /^sha256:[a-f0-9]{64}$/u.test(message.snapshotHash);
}

function safeErrorCode(error: unknown): string {
  const candidate = error instanceof Error ? error.message : '';
  return /^[A-Z0-9_]{1,64}$/u.test(candidate) ? candidate : 'GENERATION_FAILED';
}

function boundedInteger(value: string, min: number, max: number): number {
  const parsed = Number(value);
  if (!/^\d+$/u.test(value) || !Number.isSafeInteger(parsed) || parsed < min || parsed > max) throw new Error('GENERATION_WORKER_CONFIG_INVALID');
  return parsed;
}

function signalProcessTree(child: ChildProcess, signal: NodeJS.Signals): void {
  if (!child.pid) return;
  if (process.platform !== 'win32') {
    try { process.kill(-child.pid, signal); return; } catch { /* Fall back to the direct child if its process group already exited. */ }
  }
  try { child.kill(signal); } catch { /* Process may have exited between the status check and signal. */ }
}

function dateInTimezone(value: Date, timezone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(value);
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}
