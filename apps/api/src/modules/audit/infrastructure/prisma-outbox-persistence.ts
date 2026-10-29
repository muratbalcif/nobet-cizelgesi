import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../../shared/database/prisma.service';
import { ClaimedOutboxEvent, OutboxPersistence } from '../application/outbox-publisher.port';

@Injectable()
export class PrismaOutboxPersistence implements OutboxPersistence {
  constructor(private readonly db: PrismaService) {}

  async claimBatch(now: Date, leaseUntil: Date, limit: number, eventTypePattern?: string, aggregateId?: string): Promise<ClaimedOutboxEvent[]> {
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new RangeError('OUTBOX_BATCH_SIZE_INVALID');
    const lockToken = randomUUID();
    const eventPattern = eventTypePattern ?? null;
    const scopedAggregateId = aggregateId ?? null;
    return this.db.$transaction(async (tx) => tx.$queryRaw<ClaimedOutboxEvent[]>`
      WITH candidates AS (
        SELECT "id"
        FROM "OutboxEvent"
        WHERE (${eventPattern}::text IS NULL OR "eventType" LIKE ${eventPattern})
          AND (${scopedAggregateId}::text IS NULL OR "aggregateId" = ${scopedAggregateId})
          AND (("status" = 'PENDING'::"OutboxEventStatus" AND "availableAt" <= ${now})
           OR ("status" = 'PROCESSING'::"OutboxEventStatus" AND "lockedUntil" <= ${now}))
        ORDER BY "availableAt", "createdAt"
        LIMIT ${limit}
        FOR UPDATE SKIP LOCKED
      )
      UPDATE "OutboxEvent" AS event
      SET "status" = 'PROCESSING'::"OutboxEventStatus",
          "attempts" = event."attempts" + 1,
          "lockedUntil" = ${leaseUntil},
          "lockToken" = ${lockToken},
          "updatedAt" = ${now}
      FROM candidates
      WHERE event."id" = candidates."id"
      RETURNING event."id", event."eventId", event."organizationId", event."aggregateType",
                event."aggregateId", event."eventType", event."payload", event."correlationId",
                event."requestId", event."attempts", event."lockToken"
    `);
  }

  async markDelivered(id: string, lockToken: string, deliveredAt: Date): Promise<boolean> {
    const result = await this.db.outboxEvent.updateMany({
      where: { id, status: 'PROCESSING', lockToken },
      data: { status: 'DELIVERED', deliveredAt, lockedUntil: null, lockToken: null, lastErrorCode: null },
    });
    return result.count === 1;
  }

  async markFailed(
    id: string,
    lockToken: string,
    availableAt: Date,
    errorCode: string,
    deadLetter: boolean,
  ): Promise<boolean> {
    const result = await this.db.outboxEvent.updateMany({
      where: { id, status: 'PROCESSING', lockToken },
      data: {
        status: deadLetter ? 'DEAD_LETTER' : 'PENDING',
        availableAt,
        lockedUntil: null,
        lockToken: null,
        lastErrorCode: errorCode,
      },
    });
    return result.count === 1;
  }
}
