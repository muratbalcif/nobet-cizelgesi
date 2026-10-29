import { BadRequestException, ConflictException, Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { ActorContext } from '../../tenancy/application/actor-context';
import { RequestContext } from '../../../shared/http/request-context';
import { assertValidPeriod, assertValidPreference } from '../domain/availability-policy';
import {
  AVAILABILITY_PERSISTENCE,
  AvailabilityInput,
  AvailabilityPersistence,
  LeaveRequestInput,
  PeriodFilter,
} from './availability-persistence.port';

const MAX_RANGE_MS = 93 * 24 * 60 * 60 * 1000;

@Injectable()
export class AvailabilityService {
  constructor(@Inject(AVAILABILITY_PERSISTENCE) private readonly persistence: AvailabilityPersistence) {}

  listLeaves(workspaceId: string, query: PeriodFilter) {
    return this.persistence.listLeaves(workspaceId, this.validateFilter(query));
  }

  createLeave(actor: ActorContext, workspaceId: string, input: LeaveRequestInput, request: RequestContext) {
    this.validatePeriod(input.startsAt, input.endsAt);
    return this.persistence.createLeave(workspaceId, input, this.audit(actor, request));
  }

  decideLeave(actor: ActorContext, workspaceId: string, id: string, status: 'APPROVED' | 'REJECTED', request: RequestContext) {
    if (status !== 'APPROVED' && status !== 'REJECTED') throw new BadRequestException('LEAVE_DECISION_INVALID');
    return this.persistence.decideLeave(workspaceId, id, status, this.audit(actor, request));
  }

  listAvailability(workspaceId: string, query: PeriodFilter) {
    return this.persistence.listAvailability(workspaceId, this.validateFilter(query));
  }

  createAvailability(actor: ActorContext, workspaceId: string, input: AvailabilityInput, request: RequestContext) {
    this.validatePeriod(input.startsAt, input.endsAt);
    if (input.kind === 'UNAVAILABLE' && (input.preferenceCode !== undefined || input.weight !== undefined)) {
      throw new BadRequestException('AVAILABILITY_FIELDS_INVALID');
    }
    if (input.kind === 'PREFERENCE') {
      try {
        assertValidPreference(input.preferenceCode ?? '', input.weight ?? Number.NaN);
      } catch {
        throw new BadRequestException('AVAILABILITY_PREFERENCE_INVALID');
      }
    }
    return this.persistence.createAvailability(workspaceId, input, this.audit(actor, request));
  }

  deleteAvailability(actor: ActorContext, workspaceId: string, id: string, request: RequestContext) {
    return this.persistence.deleteAvailability(workspaceId, id, this.audit(actor, request));
  }

  solverInput(workspaceId: string, from: string | Date, to: string | Date) {
    const range = this.parseRange(from, to);
    return this.persistence.solverInput(workspaceId, range.from, range.to);
  }

  private validateFilter(filter: PeriodFilter): PeriodFilter {
    return { ...filter, ...this.parseRange(filter.from, filter.to) };
  }

  private validatePeriod(startsAt: Date, endsAt: Date): void {
    try { assertValidPeriod(startsAt, endsAt); }
    catch { throw new BadRequestException('AVAILABILITY_PERIOD_INVALID'); }
    if (endsAt.getTime() - startsAt.getTime() > MAX_RANGE_MS) throw new BadRequestException('AVAILABILITY_RANGE_TOO_LONG');
  }

  private parseRange(from: string | Date, to: string | Date): { from: Date; to: Date } {
    const range = { from: from instanceof Date ? from : new Date(from), to: to instanceof Date ? to : new Date(to) };
    try { this.validatePeriod(range.from, range.to); }
    catch (error) { throw error; }
    return range;
  }

  private audit(actor: ActorContext, request: RequestContext) {
    return { actorId: actor.userId, correlationId: request.correlationId, requestId: request.requestId, eventId: randomUUID() };
  }
}
