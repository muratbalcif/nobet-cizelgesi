import { Inject, Injectable } from '@nestjs/common';
import {
  OUTBOX_PERSISTENCE,
  OUTBOX_PUBLISHER,
  OutboxPersistence,
  OutboxPublisher,
} from './outbox-publisher.port';

const MAX_ATTEMPTS = 5;
const LEASE_MS = 30_000;
const MAX_RETRY_DELAY_MS = 60_000;

@Injectable()
export class OutboxProcessor {
  constructor(
    @Inject(OUTBOX_PERSISTENCE) private readonly persistence: OutboxPersistence,
    @Inject(OUTBOX_PUBLISHER) private readonly publisher: OutboxPublisher,
  ) {}

  async runBatch(limit = 25, eventTypePattern?: string, aggregateId?: string): Promise<{ claimed: number; delivered: number; retried: number; deadLettered: number }> {
    const now = new Date();
    const events = await this.persistence.claimBatch(now, new Date(now.getTime() + LEASE_MS), limit, eventTypePattern, aggregateId);
    const result = { claimed: events.length, delivered: 0, retried: 0, deadLettered: 0 };
    for (const event of events) {
      try {
        await this.publisher.publish(event);
      } catch {
        const deadLetter = event.attempts >= MAX_ATTEMPTS;
        const retryDelay = Math.min(MAX_RETRY_DELAY_MS, 1000 * 2 ** Math.max(0, event.attempts - 1));
        const updated = await this.persistence.markFailed(
          event.id,
          event.lockToken,
          new Date(Date.now() + retryDelay),
          'OUTBOX_PUBLISH_FAILED',
          deadLetter,
        );
        if (updated) result[deadLetter ? 'deadLettered' : 'retried']++;
        continue;
      }
      if (await this.persistence.markDelivered(event.id, event.lockToken, new Date())) result.delivered++;
    }
    return result;
  }
}
