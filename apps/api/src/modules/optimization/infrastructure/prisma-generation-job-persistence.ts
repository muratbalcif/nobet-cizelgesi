import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../../shared/database/prisma.service';
import { RequestContext } from '../../../shared/http/request-context';
import { ActorContext } from '../../tenancy/application/actor-context';
import { AUDIT_OUTBOX_WRITER, AuditOutboxWriter } from '../../audit/application/audit-outbox.port';
import { GenerationQueue, GENERATION_QUEUE } from '../application/generation-queue.port';
import { GenerationJobPersistence } from '../application/generation-job-persistence.port';
import { observabilityMetrics } from '../../../shared/observability/observability-metrics';
import { writeStructuredLog } from '../../../shared/observability/structured-log';

@Injectable()
export class PrismaGenerationJobPersistence implements GenerationJobPersistence {
  constructor(private readonly db: PrismaService,
    @Inject(GENERATION_QUEUE) private readonly queue: GenerationQueue,
    @Inject(AUDIT_OUTBOX_WRITER) private readonly auditOutbox: AuditOutboxWriter) {}

  async get(tenantId: string, scheduleId: string, revisionId: string, jobId: string) {
    const job = await this.db.generationJob.findFirst({
      where: { jobId, organizationId: tenantId, scheduleId, revisionId },
      select: { jobId: true, organizationId: true, scheduleId: true, revisionId: true, snapshotHash: true, status: true,
        progress: true, attempts: true, maxAttempts: true, timeoutSeconds: true, idempotencyKey: true, errorCode: true,
        correlationId: true, requestId: true, result: true, createdAt: true, startedAt: true, completedAt: true, cancelledAt: true },
    });
    if (!job) throw new NotFoundException('GENERATION_JOB_NOT_FOUND');
    return { ...job, correlationId: job.correlationId ?? `generation:${job.jobId}`, tenantId: job.organizationId };
  }

  async getInWorkspace(tenantId: string, jobId: string) {
    const scoped = await this.db.generationJob.findFirst({ where: { jobId, organizationId: tenantId }, select: { scheduleId: true, revisionId: true } });
    if (!scoped) throw new NotFoundException('GENERATION_JOB_NOT_FOUND');
    return this.get(tenantId, scoped.scheduleId, scoped.revisionId, jobId);
  }

  async cancelInWorkspace(actor: ActorContext, tenantId: string, jobId: string, request: RequestContext) {
    const scoped = await this.db.generationJob.findFirst({ where: { jobId, organizationId: tenantId }, select: { scheduleId: true, revisionId: true } });
    if (!scoped) throw new NotFoundException('GENERATION_JOB_NOT_FOUND');
    return this.cancel(actor, tenantId, scoped.scheduleId, scoped.revisionId, jobId, request);
  }

  async cancel(actor: ActorContext, tenantId: string, scheduleId: string, revisionId: string, jobId: string, request: RequestContext) {
    const result = await this.db.$transaction(async (tx) => {
      const existing = await tx.generationJob.findFirst({ where: { jobId, organizationId: tenantId, scheduleId, revisionId }, select: { sourceRevisionVersion: true } });
      if (!existing) throw new NotFoundException('GENERATION_JOB_NOT_FOUND');
      const changed = await tx.generationJob.updateMany({
        where: { jobId, organizationId: tenantId, scheduleId, revisionId, status: { in: ['QUEUED', 'RUNNING'] } },
        data: { status: 'CANCELLED', cancelledAt: new Date(), errorCode: null },
      });
      if (!changed.count) throw new ConflictException('GENERATION_JOB_NOT_CANCELLABLE');
      const reopened = await tx.scheduleRevision.updateMany({
        where: { id: revisionId, scheduleId, organizationId: tenantId, status: 'GENERATING', version: existing.sourceRevisionVersion + 1 },
        data: { status: 'DRAFT', version: { increment: 1 } },
      });
      if (reopened.count === 1) {
        await tx.schedule.updateMany({ where: { id: scheduleId, organizationId: tenantId, status: 'GENERATING' }, data: { status: 'DRAFT', version: { increment: 1 } } });
      }
      await this.auditOutbox.append(tx, { eventId: randomUUID(), actorId: actor.userId, organizationId: tenantId,
        action: 'schedule.generation.cancelled', eventType: 'generation.job.cancelled', aggregateType: 'GenerationJob', aggregateId: jobId,
        correlationId: request.correlationId, requestId: request.requestId, payload: { jobId, scheduleId, revisionId } });
      return tx.generationJob.findUniqueOrThrow({ where: { jobId }, select: { attempts: true } });
    });
    await this.queue.cancel(result.attempts > 0 ? `${jobId}-retry-${result.attempts}` : jobId).catch(() => undefined);
    observabilityMetrics.observeGeneration({ outcome: 'cancelled' });
    writeStructuredLog('info', 'generation.job.cancelled', { jobId, requestId: request.requestId, correlationId: request.correlationId, outcome: 'cancelled' });
    return this.get(tenantId, scheduleId, revisionId, jobId);
  }

  async retry(actor: ActorContext, tenantId: string, scheduleId: string, revisionId: string, jobId: string, request: RequestContext) {
    await this.db.$transaction(async (tx) => {
      const job = await tx.generationJob.findFirst({ where: { jobId, organizationId: tenantId, scheduleId, revisionId }, include: { revision: { select: { status: true, version: true } } } });
      if (!job) throw new NotFoundException('GENERATION_JOB_NOT_FOUND');
      if (job.status !== 'FAILED' || job.attempts >= job.maxAttempts || job.revision.status !== 'GENERATING'
        || job.revision.version !== job.sourceRevisionVersion + 1) throw new ConflictException('GENERATION_JOB_NOT_RETRYABLE');
      const changed = await tx.generationJob.updateMany({ where: { jobId, organizationId: tenantId, status: 'FAILED', attempts: job.attempts,
        snapshotHash: job.snapshotHash, revision: { is: { scheduleId, organizationId: tenantId, status: 'GENERATING', version: job.sourceRevisionVersion + 1 } } },
      data: { status: 'QUEUED', progress: 0, errorCode: null } });
      if (changed.count !== 1) throw new ConflictException('GENERATION_JOB_NOT_RETRYABLE');
      const deliveryId = `${jobId}-retry-${job.attempts}`;
      observabilityMetrics.observeGeneration({ outcome: 'retry' });
      writeStructuredLog('warn', 'generation.job.retry_requested', { jobId, requestId: job.requestId ?? request.requestId, correlationId: job.correlationId ?? `generation:${jobId}`, attempt: job.attempts, outcome: 'retry' });
      await this.auditOutbox.append(tx, { eventId: randomUUID(), actorId: actor.userId, organizationId: tenantId,
        action: 'schedule.generation.retried', eventType: 'generation.job.queued', aggregateType: 'GenerationJob', aggregateId: jobId,
        correlationId: job.correlationId ?? `generation:${jobId}`, requestId: job.requestId ?? request.requestId,
        payload: { jobId, deliveryId, tenantId, scheduleId, revisionId, snapshotHash: job.snapshotHash, correlationId: job.correlationId ?? `generation:${jobId}`, requestId: job.requestId ?? request.requestId } });
    });
    return this.get(tenantId, scheduleId, revisionId, jobId);
  }
}
