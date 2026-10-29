import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { OutboxProcessor } from '../application/outbox-processor';

@Injectable()
export class OutboxWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OutboxWorker.name);
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(private readonly processor: OutboxProcessor) {}

  onModuleInit(): void {
    if (process.env.OUTBOX_WORKER_ENABLED !== 'true') return;
    this.timer = setInterval(() => void this.tick(), 1000);
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  private async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const result = await this.processor.runBatch();
      if (result.claimed > 0) this.logger.log(JSON.stringify({ event: 'outbox.batch.finished', ...result }));
    } catch {
      this.logger.error(JSON.stringify({ event: 'outbox.batch.failed', errorCode: 'OUTBOX_BATCH_FAILED' }));
    } finally {
      this.running = false;
    }
  }
}
