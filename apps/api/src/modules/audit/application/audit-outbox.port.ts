export interface AuditOutboxRecord {
  readonly eventId: string;
  readonly actorId: string;
  readonly organizationId: string;
  readonly action: string;
  readonly eventType: string;
  readonly aggregateType: string;
  readonly aggregateId: string;
  readonly correlationId: string;
  readonly requestId: string;
  readonly payload: Readonly<Record<string, string | number | boolean | null>>;
  readonly availableAt?: Date;
}

/** Appended by the owning context's persistence adapter using its transaction. */
export interface AuditOutboxWriter {
  append(transaction: unknown, record: AuditOutboxRecord): Promise<void>;
  appendMany(transaction: unknown, records: readonly AuditOutboxRecord[]): Promise<void>;
}

export const AUDIT_OUTBOX_WRITER = 'AUDIT_OUTBOX_WRITER';
