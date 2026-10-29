import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { OutboxEvent, OutboxPublisher } from '../application/outbox-publisher.port';

@Injectable()
export class HttpOutboxPublisher implements OutboxPublisher {
  async publish(event: OutboxEvent): Promise<void> {
    const endpoint = process.env.OUTBOX_WEBHOOK_URL;
    if (!endpoint) throw new ServiceUnavailableException('OUTBOX_PUBLISHER_NOT_CONFIGURED');
    let url: URL;
    try {
      url = new URL(endpoint);
    } catch {
      throw new ServiceUnavailableException('OUTBOX_PUBLISHER_NOT_CONFIGURED');
    }
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '::1'].includes(url.hostname))) {
      throw new ServiceUnavailableException('OUTBOX_PUBLISHER_NOT_CONFIGURED');
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    try {
      const token = process.env.OUTBOX_WEBHOOK_TOKEN;
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'idempotency-key': event.eventId,
          ...(token ? { authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          eventId: event.eventId,
          organizationId: event.organizationId,
          aggregateType: event.aggregateType,
          aggregateId: event.aggregateId,
          eventType: event.eventType,
          payload: event.payload,
          correlationId: event.correlationId,
          requestId: event.requestId,
        }),
        signal: controller.signal,
      });
      if (!response.ok) throw new Error('PUBLISH_REJECTED');
    } catch {
      throw new ServiceUnavailableException('OUTBOX_PUBLISH_FAILED');
    } finally {
      clearTimeout(timeout);
    }
  }
}
