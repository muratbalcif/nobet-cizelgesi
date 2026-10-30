import { Inject, Injectable } from '@nestjs/common';
import { OutboxEvent, OutboxPublisher } from '../../audit/application/outbox-publisher.port';
import { HttpOutboxPublisher } from '../../audit/infrastructure/http-outbox-publisher';
import { GenerationQueue, GenerationQueueMessage, GENERATION_QUEUE } from '../application/generation-queue.port';
import { writeStructuredLog } from '../../../shared/observability/structured-log';
import { observabilityMetrics } from '../../../shared/observability/observability-metrics';

@Injectable()
export class GenerationOutboxPublisher implements OutboxPublisher {
  constructor(@Inject(GENERATION_QUEUE) private readonly queue: GenerationQueue, private readonly http: HttpOutboxPublisher) {}

  async publish(event: OutboxEvent): Promise<void> {
    if (['generation.job.completed', 'generation.job.failed', 'generation.job.cancelled'].includes(event.eventType)) return;
    if (event.eventType !== 'generation.job.queued') return this.http.publish(event);
    const payload = event.payload;
    if (!isGenerationMessage(payload)) throw new Error('GENERATION_OUTBOX_PAYLOAD_INVALID');
    try {
      await this.queue.enqueue({ ...payload, correlationId: event.correlationId, requestId: event.requestId });
    } catch {
      observabilityMetrics.observeGeneration({ outcome: 'retry', errorCode: 'GENERATION_ENQUEUE_FAILED' });
      writeStructuredLog('error', 'generation.queue.enqueue_failed', { jobId: payload.jobId, requestId: event.requestId, correlationId: event.correlationId, outcome: 'retry', errorCode: 'GENERATION_ENQUEUE_FAILED' });
      throw new Error('GENERATION_ENQUEUE_FAILED');
    }
  }
}

function isGenerationMessage(value: Record<string, unknown>): value is Record<string, unknown> & GenerationQueueMessage {
  return typeof value.jobId === 'string' && typeof value.deliveryId === 'string' && typeof value.tenantId === 'string'
    && typeof value.revisionId === 'string' && typeof value.snapshotHash === 'string'
    && (value.correlationId === undefined || typeof value.correlationId === 'string')
    && (value.requestId === undefined || typeof value.requestId === 'string')
    && /^sha256:[a-f0-9]{64}$/u.test(value.snapshotHash);
}
