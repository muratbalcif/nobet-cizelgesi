import { BadRequestException, ConflictException, Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { ActorContext } from '../../tenancy/application/actor-context';
import { RequestContext } from '../../../shared/http/request-context';
import { canTransitionTemporaryRequest, validateTemporaryPeriod } from '../domain/temporary-staffing-policy';
import { ExternalPersonInput, TEMPORARY_STAFFING_PERSISTENCE, TemporaryRequestInput, TemporaryStaffingPersistence } from './temporary-staffing-persistence.port';

@Injectable()
export class TemporaryStaffingService {
  constructor(@Inject(TEMPORARY_STAFFING_PERSISTENCE) private readonly persistence: TemporaryStaffingPersistence) {}

  listPeople(workspaceId: string) {
    return this.persistence.listPeople(workspaceId);
  }

  createPerson(actor: ActorContext, workspaceId: string, input: ExternalPersonInput, request: RequestContext) {
    const normalized = this.normalizePerson(input);
    return this.persistence.createPersonAndRequest(workspaceId, normalized, this.audit(actor, request, true));
  }

  createRequest(actor: ActorContext, workspaceId: string, personId: string, input: TemporaryRequestInput, request: RequestContext) {
    return this.persistence.createRequest(workspaceId, personId, this.normalizeRequest(input), this.audit(actor, request));
  }

  confirm(actor: ActorContext, workspaceId: string, requestId: string, request: RequestContext) {
    if (!canTransitionTemporaryRequest('UNVERIFIED_EXTERNAL', 'MANUALLY_CONFIRMED')) throw new ConflictException('TEMPORARY_REQUEST_TRANSITION_INVALID');
    return this.persistence.confirmRequest(workspaceId, requestId, actor.userId, this.audit(actor, request));
  }

  cancel(actor: ActorContext, workspaceId: string, requestId: string, request: RequestContext) {
    return this.persistence.cancelRequest(workspaceId, requestId, this.audit(actor, request));
  }

  private normalizePerson(input: ExternalPersonInput): ExternalPersonInput {
    const displayName = input.displayName.trim();
    if (displayName.length < 2 || displayName.length > 120) throw new BadRequestException('EXTERNAL_PERSON_NAME_INVALID');
    return { displayName, ...this.normalizeRequest(input) };
  }

  private normalizeRequest(input: TemporaryRequestInput): TemporaryRequestInput {
    const sourceUnitLabel = input.sourceUnitLabel.trim();
    if (sourceUnitLabel.length < 2 || sourceUnitLabel.length > 120) throw new BadRequestException('TEMPORARY_SOURCE_UNIT_INVALID');
    let period: { startsAt: Date; endsAt: Date };
    try { period = validateTemporaryPeriod(input.startsAt.toISOString(), input.endsAt.toISOString()); }
    catch { throw new BadRequestException('TEMPORARY_PERIOD_INVALID'); }
    return { sourceUnitLabel, ...period, reason: input.reason };
  }

  private audit(actor: ActorContext, request: RequestContext, withPerson = false) {
    return {
      actorId: actor.userId,
      correlationId: request.correlationId,
      requestId: request.requestId,
      ...(withPerson ? { personEventId: randomUUID() } : {}),
      requestEventId: randomUUID(),
    };
  }
}

