import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { OutboxProcessor } from '../application/outbox-processor';
import { writeStructuredLog } from '../../../shared/observability/structured-log';

@Injectable()
export class OutboxWorker implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(private readonly processor: OutboxProcessor) {}

  onModuleInit(): void {
    if (process.env.OUTBOX_WORKER_ENABLED !== 'true' && process.env.GENERATION_WORKER_ENABLED !== 'true') return;
    this.timer = setInterval(() => void this.tick(), 1000);
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  private async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const onlyGeneration = process.env.OUTBOX_WORKER_ENABLED !== 'true';
      const result = await this.processor.runBatch(25, onlyGeneration ? 'generation.job.%' : undefined);
      if (result.claimed > 0) writeStructuredLog('info', 'outbox.batch.finished', { count: result.claimed });
    } catch {
      writeStructuredLog('error', 'outbox.batch.failed', { errorCode: 'OUTBOX_BATCH_FAILED' });
    } finally {
      this.running = false;
    }
  }
}
