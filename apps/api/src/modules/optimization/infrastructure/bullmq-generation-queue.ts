import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { JobsOptions, Queue } from 'bullmq';
import { GenerationQueue, GenerationQueueMessage, GENERATION_QUEUE_NAME } from '../application/generation-queue.port';
import { observabilityMetrics } from '../../../shared/observability/observability-metrics';

@Injectable()
export class BullMqGenerationQueue implements GenerationQueue, OnModuleDestroy {
  private readonly queue: Queue<GenerationQueueMessage>;

  constructor() {
    this.queue = new Queue<GenerationQueueMessage>(GENERATION_QUEUE_NAME, { connection: redisConnection() });
  }

  async enqueue(message: GenerationQueueMessage): Promise<void> {
    const options: JobsOptions = {
      jobId: message.deliveryId,
      attempts: 1,
      removeOnComplete: { age: 3600, count: 1000 },
      removeOnFail: { age: 86_400, count: 5000 },
    };
    await this.queue.add('generate', message, options);
  }

  async refreshMetrics(): Promise<void> {
    const counts = await this.queue.getJobCounts('waiting', 'active', 'delayed', 'failed');
    observabilityMetrics.setQueueDepth({ waiting: counts.waiting ?? 0, active: counts.active ?? 0, delayed: counts.delayed ?? 0, failed: counts.failed ?? 0 });
  }

  async checkConnection(): Promise<void> {
    const client = await this.queue.client;
    await client.info();
  }

  async cancel(deliveryId: string): Promise<void> {
    const job = await this.queue.getJob(deliveryId);
    if (!job || await job.getState() === 'active') return;
    await job.remove();
  }

  async onModuleDestroy(): Promise<void> {
    await this.queue.close();
  }
}

export function redisConnection() {
  const value = process.env.REDIS_URL ?? (process.env.NODE_ENV === 'production' ? undefined : 'redis://localhost:56379');
  if (!value) throw new Error('REDIS_URL_REQUIRED');
  const url = new URL(value);
  if (url.protocol !== 'redis:' && url.protocol !== 'rediss:') throw new Error('REDIS_URL_INVALID');
  return {
    host: url.hostname,
    port: Number(url.port || (url.protocol === 'rediss:' ? 6380 : 6379)),
    username: url.username ? decodeURIComponent(url.username) : undefined,
    password: url.password ? decodeURIComponent(url.password) : undefined,
    db: url.pathname.length > 1 ? Number(url.pathname.slice(1)) : 0,
    maxRetriesPerRequest: null,
    ...(url.protocol === 'rediss:' ? { tls: {} } : {}),
  };
}
