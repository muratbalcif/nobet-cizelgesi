import { Injectable, Logger, OnModuleDestroy, OnModuleInit, Inject } from '@nestjs/common';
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
import { validateSolverResultAgainstRules } from '../domain/validate-solver-result';
import { verifyRuleSetVersion } from '../../policies/domain/rule-set-policy';
import { SolverInputV2 } from '../domain/solver-contract-v2';
import { GenerationQueueMessage, GENERATION_QUEUE_NAME } from '../application/generation-queue.port';
import { generationRetryDelayMs } from '../domain/generation-job';
import { SolverSnapshotStore, SOLVER_SNAPSHOT_STORE } from '../application/solver-snapshot.port';
import { redisConnection } from './bullmq-generation-queue';
import { createSolverWorkerRequest, validateSolverWorkerResponse } from '../domain/solver-worker-contract';
import { safeSolverStderrSummary, solverSubprocessEnvironment } from './solver-process-policy';

@Injectable()
export class GenerationWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(GenerationWorker.name);
  private worker?: Worker<GenerationQueueMessage>;
  private readonly activeChildren = new Set<ChildProcess>();

  constructor(private readonly db: PrismaService,
    @Inject(SOLVER_SNAPSHOT_STORE) private readonly snapshots: SolverSnapshotStore,
    @Inject(AUDIT_OUTBOX_WRITER) private readonly auditOutbox: AuditOutboxWriter) {}

  onModuleInit(): void {
    if (process.env.GENERATION_WORKER_ENABLED !== 'true') return;
    const concurrency = boundedInteger(process.env.GENERATION_WORKER_CONCURRENCY ?? '2', 1, 10);
    this.worker = new Worker<GenerationQueueMessage>(GENERATION_QUEUE_NAME, (job) => this.process(job), {
      connection: redisConnection(), concurrency, lockDuration: 30_000,
    });
    this.worker.on('failed', (job, error) => this.logger.warn(JSON.stringify({ event: 'generation.worker.job_failed', jobId: job?.data.jobId, errorCode: safeErrorCode(error) })));
    this.worker.on('error', () => this.logger.error(JSON.stringify({ event: 'generation.worker.connection_failed', errorCode: 'REDIS_WORKER_ERROR' })));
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
    if (!row || row.status === 'CANCELLED' || row.status === 'COMPLETED') return;
    if (row.status !== 'QUEUED') return;
    const started = await this.db.generationJob.updateMany({
      where: { jobId: row.jobId, organizationId: row.organizationId, snapshotHash: row.snapshotHash, status: 'QUEUED', attempts: { lt: row.maxAttempts },
        revision: { is: { scheduleId: row.scheduleId, organizationId: row.organizationId, status: 'GENERATING', version: row.sourceRevisionVersion + 1 } } },
      data: { status: 'RUNNING', progress: 1, attempts: { increment: 1 }, startedAt: new Date(), errorCode: null },
    });
    if (started.count !== 1) {
      await this.markStaleOrExhausted(row);
      return;
    }
    const attempt = row.attempts + 1;
    try {
      const input = await this.snapshots.getForWorker(row.jobId, row.snapshotHash);
      const progressed = await this.db.generationJob.updateMany({ where: { jobId: row.jobId, status: 'RUNNING' }, data: { progress: 10 } });
      if (progressed.count !== 1) return;
      const correlationId = row.correlationId ?? `generation:${row.jobId}`;
      const raw = await this.runSolver(input, row.timeoutSeconds, row.jobId, correlationId);
      if (raw === null) return;
      const result = validateSolverWorkerResponse(raw, correlationId, input);
      if (result.status === 'INVALID_INPUT') throw new Error('SOLVER_INVALID_INPUT');
      if (result.status === 'ENGINE_ERROR') throw new Error('ENGINE_ERROR');
      if (result.status === 'OPTIMAL' || result.status === 'FEASIBLE') await this.validateHardRules(result, input);
      await this.complete(row, result);
    } catch (error) {
      const code = safeErrorCode(error);
      const retry = await this.failAttempt(row, attempt, code);
      if (retry) throw new Error(code);
    }
  }

  private async complete(row: GenerationJob, result: Record<string, unknown> & { status: string }): Promise<void> {
    await this.db.$transaction(async (tx) => {
      const current = await tx.generationJob.findFirst({ where: { jobId: row.jobId, organizationId: row.organizationId }, include: { revision: { select: { status: true, version: true } } } });
      if (!current || current.status === 'CANCELLED') return;
      if (current.status !== 'RUNNING' || current.snapshotHash !== row.snapshotHash || current.revision.status !== 'GENERATING'
        || current.revision.version !== current.sourceRevisionVersion + 1) {
        const stale = await tx.generationJob.updateMany({ where: { jobId: row.jobId, organizationId: row.organizationId, status: 'RUNNING' },
          data: { status: 'FAILED', errorCode: 'STALE_REVISION', completedAt: new Date() } });
        if (stale.count) await this.auditOutbox.append(tx, { eventId: randomUUID(), actorId: row.createdBy, organizationId: row.organizationId,
          action: 'schedule.generation.stale', eventType: 'generation.job.failed', aggregateType: 'GenerationJob', aggregateId: row.jobId,
          correlationId: row.correlationId ?? `generation:${row.jobId}`, requestId: row.jobId,
          payload: { jobId: row.jobId, scheduleId: row.scheduleId, revisionId: row.revisionId, snapshotHash: row.snapshotHash, errorCode: 'STALE_REVISION' } });
        return;
      }
      const changed = await tx.generationJob.updateMany({ where: { jobId: row.jobId, organizationId: row.organizationId, status: 'RUNNING', snapshotHash: row.snapshotHash,
        revision: { is: { scheduleId: row.scheduleId, organizationId: row.organizationId, status: 'GENERATING', version: row.sourceRevisionVersion + 1 } } },
      data: { status: 'COMPLETED', progress: 100, result: result as Prisma.InputJsonValue, errorCode: null, completedAt: new Date() } });
      if (!changed.count) return;
      if (result.status !== 'OPTIMAL' && result.status !== 'FEASIBLE') {
        const reopened = await tx.scheduleRevision.updateMany({ where: { id: row.revisionId, scheduleId: row.scheduleId,
          organizationId: row.organizationId, status: 'GENERATING', version: current.sourceRevisionVersion + 1 }, data: { status: 'DRAFT', version: { increment: 1 } } });
        if (reopened.count) await tx.schedule.updateMany({ where: { id: row.scheduleId, organizationId: row.organizationId, status: 'GENERATING' }, data: { status: 'DRAFT', version: { increment: 1 } } });
      }
      await this.auditOutbox.append(tx, { eventId: randomUUID(), actorId: row.createdBy, organizationId: row.organizationId,
        action: 'schedule.generation.completed', eventType: 'generation.job.completed', aggregateType: 'GenerationJob', aggregateId: row.jobId,
        correlationId: row.correlationId ?? `generation:${row.jobId}`, requestId: row.jobId,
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
          correlationId: row.correlationId ?? `generation:${row.jobId}`, requestId: row.jobId,
          payload: { jobId: row.jobId, deliveryId, tenantId: row.organizationId, scheduleId: row.scheduleId, revisionId: row.revisionId, snapshotHash: row.snapshotHash, correlationId: row.correlationId ?? `generation:${row.jobId}` },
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
          correlationId: row.correlationId ?? `generation:${row.jobId}`, requestId: row.jobId,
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
        correlationId: row.correlationId ?? `generation:${row.jobId}`, requestId: row.jobId,
        payload: { jobId: row.jobId, scheduleId: row.scheduleId, revisionId: row.revisionId, snapshotHash: row.snapshotHash, errorCode: code } });
    });
  }

  private async validateHardRules(result: Record<string, unknown> & { status: string }, input: SolverInputV2): Promise<void> {
    const version = await this.db.ruleSetVersion.findFirst({ where: { id: input.rulesetVersionId, organizationId: input.tenantId }, select: { schemaVersion: true, checksum: true, snapshot: true } });
    if (!version || version.checksum !== input.rulesetChecksum) throw new Error('SOLVER_RULESET_SNAPSHOT_MISMATCH');
    const policy = verifyRuleSetVersion({ schemaVersion: version.schemaVersion, checksum: version.checksum, snapshot: version.snapshot });
    const employees = input.employees as Array<{ id: string; profession: string; skillCodes: string[]; fte: number; eligible: boolean }>;
    const shifts = input.shifts as Array<{ id: string; startsAt: string; endsAt: string; localDate: string; dayType: 'WEEKDAY' | 'WEEKEND' | 'HOLIDAY'; period: 'DAY' | 'NIGHT'; requiredCount: number; profession: string; skillCode: string | null }>;
    const assignments = result.assignments as Array<{ employeeId: string; shiftId: string }>;
    const lockedAssignments = input.lockedAssignments as Array<{ employeeId: string; shiftId: string }>;
    const approvedAbsences = input.approvedAbsences as Array<{ employeeId: string; startsAt: string; endsAt: string }>;
    const unavailablePeriods = input.unavailablePeriods as Array<{ employeeId: string; startsAt: string; endsAt: string }>;
    const preferences = input.preferences as Array<{ employeeId: string; code: 'DAY' | 'NIGHT' | 'WEEKEND'; startsAt: string; endsAt: string; weight: number }>;
    if (lockedAssignments.some((locked) => !assignments.some((assignment) => assignment.employeeId === locked.employeeId && assignment.shiftId === locked.shiftId))) {
      throw new Error('SOLVER_LOCKED_ASSIGNMENT_MISSING');
    }
    if (shifts.some((shift) => assignments.filter((assignment) => assignment.shiftId === shift.id).length !== shift.requiredCount)) {
      throw new Error('SOLVER_SHIFT_COVERAGE_MISMATCH');
    }
    // Re-evaluate the result against the exact immutable policy and solver snapshot before storage.
    const ruleInput = {
      snapshot: { minimumRestMinutes: input.minimumRestMinutes, maximumWorkMinutesPerRolling7Days: input.maximumWorkMinutesPerRolling7Days,
        maximumConsecutiveShiftDays: input.maximumConsecutiveShiftDays, fairnessWeights: input.fairnessWeights,
        requiredQualifications: policy.snapshot.requiredQualifications },
      employees: employees.map((employee) => ({ id: employee.id, profession: employee.profession, skills: employee.skillCodes, fte: employee.fte, active: employee.eligible })),
      shifts: shifts.map((shift) => ({ ...shift, requiredSkillCode: shift.skillCode })),
      assignments,
      approvedAbsences,
      unavailablePeriods,
      preferences,
      // Locked duties are included in the solver's returned assignment list; duplicating them here would count twice.
      lockedAssignments: [],
    };
    const v1Envelope = { schemaVersion: '1.0', jobId: input.jobId, snapshotHash: input.snapshotHash, status: result.status, assignments };
    validateSolverResultAgainstRules(v1Envelope, { jobId: input.jobId, snapshotHash: input.snapshotHash,
      employeeIds: employees.map(({ id }) => id), shiftIds: shifts.map(({ id }) => id) }, ruleInput);
  }

  private async runSolver(input: SolverInputV2, timeoutSeconds: number, jobId: string, correlationId: string): Promise<unknown> {
    const configured = process.env.SOLVER_PYTHON_BIN;
    const rootFromCwd = existsSync(resolve(process.cwd(), 'apps/solver/solver.py')) ? process.cwd() : resolve(process.cwd(), '../..');
    const localPython = resolve(rootFromCwd, 'apps/solver/.venv/bin/python');
    const binary = configured || (existsSync(localPython) ? localPython : 'python3');
    const configuredScript = process.env.SOLVER_SCRIPT_PATH ?? 'apps/solver/solver.py';
    const script = resolve(rootFromCwd, configuredScript);
    const env = solverSubprocessEnvironment(timeoutSeconds);
    const protocolRequest = createSolverWorkerRequest(correlationId, input);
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
        if (stderrBytes > 0) this.logger.warn(JSON.stringify({ event: 'generation.worker.solver_stderr', jobId, correlationId,
          stderrBytes, capturedBytes: stderrSummary.bytes, stderrSha256: stderrSummary.sha256, codes: stderrSummary.codes }));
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
  return ['jobId', 'deliveryId', 'tenantId', 'revisionId'].every((key) => typeof message[key] === 'string')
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
