import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuditOutboxRecord, AuditOutboxWriter } from '../application/audit-outbox.port';

@Injectable()
export class PrismaAuditOutboxWriter implements AuditOutboxWriter {
  async append(transaction: unknown, record: AuditOutboxRecord): Promise<void> {
    const tx = transaction as Prisma.TransactionClient;
    await tx.auditEvent.create({
      data: {
        eventId: record.eventId,
        actorId: record.actorId,
        organizationId: record.organizationId,
        action: record.action,
        aggregateType: record.aggregateType,
        aggregateId: record.aggregateId,
        correlationId: record.correlationId,
        requestId: record.requestId,
        payload: record.payload,
      },
    });
    await tx.outboxEvent.create({
      data: {
        eventId: record.eventId,
        organizationId: record.organizationId,
        aggregateType: record.aggregateType,
        aggregateId: record.aggregateId,
        eventType: record.eventType,
        correlationId: record.correlationId,
        requestId: record.requestId,
        payload: record.payload,
        ...(record.availableAt ? { availableAt: record.availableAt } : {}),
      },
    });
  }

  async appendMany(transaction: unknown, records: readonly AuditOutboxRecord[]): Promise<void> {
    if (!records.length) return;
    const tx = transaction as Prisma.TransactionClient;
    await tx.auditEvent.createMany({ data: records.map((record) => ({
      eventId: record.eventId,
      actorId: record.actorId,
      organizationId: record.organizationId,
      action: record.action,
      aggregateType: record.aggregateType,
      aggregateId: record.aggregateId,
      correlationId: record.correlationId,
      requestId: record.requestId,
      payload: record.payload,
    })) });
    await tx.outboxEvent.createMany({ data: records.map((record) => ({
      eventId: record.eventId,
      organizationId: record.organizationId,
      aggregateType: record.aggregateType,
      aggregateId: record.aggregateId,
      eventType: record.eventType,
      correlationId: record.correlationId,
      requestId: record.requestId,
      payload: record.payload,
      ...(record.availableAt ? { availableAt: record.availableAt } : {}),
    })) });
  }
}
