export interface OutboxEvent {
  readonly eventId: string;
  readonly organizationId: string | null;
  readonly aggregateType: string;
  readonly aggregateId: string;
  readonly eventType: string;
  readonly payload: Record<string, unknown>;
  readonly correlationId: string;
  readonly requestId: string;
  readonly attempts: number;
}

/** Publishers must deduplicate redelivery by the stable eventId. */
export interface OutboxPublisher {
  publish(event: OutboxEvent): Promise<void>;
}

export interface ClaimedOutboxEvent extends OutboxEvent {
  readonly id: string;
  readonly lockToken: string;
}

export interface OutboxPersistence {
  claimBatch(now: Date, leaseUntil: Date, limit: number, eventTypePattern?: string, aggregateId?: string): Promise<ClaimedOutboxEvent[]>;
  markDelivered(id: string, lockToken: string, deliveredAt: Date): Promise<boolean>;
  markFailed(
    id: string,
    lockToken: string,
    availableAt: Date,
    errorCode: string,
    deadLetter: boolean,
  ): Promise<boolean>;
}

export const OUTBOX_PUBLISHER = 'OUTBOX_PUBLISHER';
export const OUTBOX_PERSISTENCE = 'OUTBOX_PERSISTENCE';
export const OUTBOX_PROCESSOR = 'OUTBOX_PROCESSOR';
