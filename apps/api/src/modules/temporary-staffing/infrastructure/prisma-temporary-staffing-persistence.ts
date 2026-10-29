import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, TemporaryStaffingStatus } from '@prisma/client';
import { PrismaService } from '../../../shared/database/prisma.service';
import { AUDIT_OUTBOX_WRITER, AuditOutboxWriter } from '../../audit/application/audit-outbox.port';
import { canTransitionTemporaryRequest, temporaryVerificationWarning } from '../domain/temporary-staffing-policy';
import { ExternalPersonInput, TemporaryRequestInput, TemporaryStaffingAuditContext, TemporaryStaffingPersistence } from '../application/temporary-staffing-persistence.port';

const personSelect = { id: true, displayName: true, createdAt: true, updatedAt: true } as const;
const requestSelect = {
  id: true, externalPersonId: true, sourceUnitLabel: true, startsAt: true, endsAt: true,
  reason: true, status: true, requestedBy: true, manuallyConfirmedBy: true,
  manuallyConfirmedAt: true, createdAt: true, updatedAt: true,
} as const;

@Injectable()
export class PrismaTemporaryStaffingPersistence implements TemporaryStaffingPersistence {
  constructor(
    private readonly db: PrismaService,
    @Inject(AUDIT_OUTBOX_WRITER) private readonly auditOutbox: AuditOutboxWriter,
  ) {}

  async listPeople(organizationId: string) {
    const people = await this.db.externalPerson.findMany({
      where: { organizationId },
      select: {
        ...personSelect,
        requests: {
          where: { organizationId },
          orderBy: [{ startsAt: 'desc' }, { id: 'desc' }],
          select: requestSelect,
        },
      },
      orderBy: [{ displayName: 'asc' }, { id: 'asc' }],
    });
    return { items: people.map((person) => ({ ...person, requests: person.requests.map((request) => this.requestView(request)) })) };
  }

  async createPersonAndRequest(organizationId: string, input: ExternalPersonInput, audit: TemporaryStaffingAuditContext) {
    return this.db.$transaction(async (tx) => {
      await this.lockWorkspace(tx, organizationId);
      const person = await tx.externalPerson.create({ data: { organizationId, displayName: input.displayName }, select: personSelect });
      const request = await tx.temporaryStaffingRequest.create({
        data: {
          organizationId,
          externalPersonId: person.id,
          sourceUnitLabel: input.sourceUnitLabel,
          startsAt: input.startsAt,
          endsAt: input.endsAt,
          reason: input.reason,
          requestedBy: audit.actorId,
        },
        select: requestSelect,
      });
      await this.appendAudit(tx, audit, organizationId, person.id, 'temporary-staffing.person.created', 'ExternalPerson', 'displayName');
      await this.appendAudit(tx, audit, organizationId, request.id, 'temporary-staffing.request.created', 'TemporaryStaffingRequest', 'externalPersonId,sourceUnitLabel,startsAt,endsAt,reason,status');
      return { ...person, requests: [this.requestView(request)] };
    }, { maxWait: 5_000, timeout: 15_000 });
  }

  async createRequest(organizationId: string, personId: string, input: TemporaryRequestInput, audit: TemporaryStaffingAuditContext) {
    return this.db.$transaction(async (tx) => {
      await this.lockWorkspace(tx, organizationId);
      const person = await tx.externalPerson.findFirst({ where: { id: personId, organizationId }, select: { id: true } });
      if (!person) throw new NotFoundException('EXTERNAL_PERSON_NOT_FOUND');
      const request = await tx.temporaryStaffingRequest.create({
        data: { organizationId, externalPersonId: personId, ...input, requestedBy: audit.actorId },
        select: requestSelect,
      });
      await this.appendAudit(tx, audit, organizationId, request.id, 'temporary-staffing.request.created', 'TemporaryStaffingRequest', 'externalPersonId,sourceUnitLabel,startsAt,endsAt,reason,status');
      return this.requestView(request);
    }, { maxWait: 5_000, timeout: 15_000 });
  }

  async confirmRequest(organizationId: string, requestId: string, actorId: string, audit: TemporaryStaffingAuditContext) {
    return this.changeRequestStatus(organizationId, requestId, 'MANUALLY_CONFIRMED', actorId, audit);
  }

  async cancelRequest(organizationId: string, requestId: string, audit: TemporaryStaffingAuditContext) {
    return this.changeRequestStatus(organizationId, requestId, 'CANCELLED', undefined, audit);
  }

  private async changeRequestStatus(
    organizationId: string,
    requestId: string,
    nextStatus: TemporaryStaffingStatus,
    actorId: string | undefined,
    audit: TemporaryStaffingAuditContext,
  ) {
    return this.db.$transaction(async (tx) => {
      await this.lockWorkspace(tx, organizationId);
      const current = await tx.temporaryStaffingRequest.findFirst({ where: { id: requestId, organizationId }, select: requestSelect });
      if (!current) throw new NotFoundException('TEMPORARY_REQUEST_NOT_FOUND');
      if (!canTransitionTemporaryRequest(current.status, nextStatus)) throw new ConflictException('TEMPORARY_REQUEST_TRANSITION_INVALID');
      const now = new Date();
      await tx.temporaryStaffingRequest.updateMany({
        where: { id: requestId, organizationId, status: current.status },
        data: {
          status: nextStatus,
          ...(nextStatus === 'MANUALLY_CONFIRMED' ? { manuallyConfirmedBy: actorId, manuallyConfirmedAt: now } : {}),
        },
      });
      const row = await tx.temporaryStaffingRequest.findFirst({ where: { id: requestId, organizationId }, select: requestSelect });
      if (!row) throw new NotFoundException('TEMPORARY_REQUEST_NOT_FOUND');
      const action = nextStatus === 'MANUALLY_CONFIRMED' ? 'confirmed' : 'cancelled';
      await this.appendAudit(tx, audit, organizationId, row.id, `temporary-staffing.request.${action}`, 'TemporaryStaffingRequest', `status${action === 'confirmed' ? ',manuallyConfirmedBy,manuallyConfirmedAt' : ''}`);
      return this.requestView(row);
    }, { maxWait: 5_000, timeout: 15_000 });
  }

  private requestView<T extends { status: TemporaryStaffingStatus }>(request: T) {
    return { ...request, verificationWarning: temporaryVerificationWarning(request.status) };
  }

  private async lockWorkspace(tx: Prisma.TransactionClient, organizationId: string): Promise<void> {
    await tx.$queryRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${organizationId}, 0)) IS NULL AS locked`);
  }

  private async appendAudit(
    tx: Prisma.TransactionClient,
    audit: TemporaryStaffingAuditContext,
    organizationId: string,
    aggregateId: string,
    action: string,
    aggregateType: 'ExternalPerson' | 'TemporaryStaffingRequest',
    changedFields: string,
  ): Promise<void> {
    await this.auditOutbox.append(tx, {
      eventId: aggregateType === 'ExternalPerson' ? audit.personEventId! : audit.requestEventId,
      actorId: audit.actorId,
      organizationId,
      action,
      eventType: action,
      aggregateType,
      aggregateId,
      correlationId: audit.correlationId,
      requestId: audit.requestId,
      payload: { changedFields },
    });
  }
}
