import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { ActorContext } from '../../tenancy/application/actor-context';
import { RequestContext } from '../../../shared/http/request-context';
import { ScheduleRevisionStatus } from '../domain/schedule-status';
import { assertAssignmentCommand, ScheduleAssignmentCommand, ScheduleAssignmentCommandError } from '../domain/schedule-assignment';
import {
  CreateScheduleInput,
  ScheduleRevisionPatch,
  ScheduleRevisionPersistence,
  SCHEDULE_REVISION_PERSISTENCE,
} from './schedule-revision-persistence.port';

@Injectable()
export class ScheduleRevisionService {
  constructor(@Inject(SCHEDULE_REVISION_PERSISTENCE) private readonly persistence: ScheduleRevisionPersistence) {}

  createSchedule(actor: ActorContext, workspaceId: string, input: CreateScheduleInput, request: RequestContext) {
    this.validatePeriod(input.startDate, input.endDate);
    const name = input.name.trim();
    if (name.length < 2 || name.length > 100) throw new BadRequestException('SCHEDULE_NAME_INVALID');
    return this.persistence.createSchedule(workspaceId, { ...input, name }, this.audit(actor, request));
  }

  prepareDraftShifts(actor: ActorContext, workspaceId: string, scheduleId: string, revisionId: string, expectedVersion: number, request: RequestContext) {
    if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1) throw new BadRequestException('SCHEDULE_REVISION_VERSION_INVALID');
    return this.persistence.prepareDraftShifts(workspaceId, scheduleId, revisionId, expectedVersion, this.audit(actor, request));
  }

  getSchedule(workspaceId: string, scheduleId: string) {
    return this.persistence.getSchedule(workspaceId, scheduleId);
  }

  listRevisions(workspaceId: string, scheduleId: string, page: number, pageSize: number) {
    return this.persistence.listRevisions(workspaceId, scheduleId, page, pageSize);
  }

  compareRevisions(workspaceId: string, scheduleId: string, baseRevisionId: string, targetRevisionId: string) {
    if (baseRevisionId === targetRevisionId) throw new BadRequestException('SCHEDULE_REVISION_COMPARE_PAIR_INVALID');
    return this.persistence.compareRevisions(workspaceId, scheduleId, baseRevisionId, targetRevisionId);
  }

  forkPublishedRevision(actor: ActorContext, workspaceId: string, scheduleId: string, sourceRevisionId: string, expectedVersion: number, request: RequestContext) {
    return this.persistence.forkPublishedRevision(workspaceId, scheduleId, sourceRevisionId, expectedVersion, this.audit(actor, request));
  }

  updateDraftRevision(actor: ActorContext, workspaceId: string, scheduleId: string, revisionId: string, expectedVersion: number, patch: ScheduleRevisionPatch, request: RequestContext) {
    this.validatePeriod(patch.startDate, patch.endDate);
    return this.persistence.updateDraftRevision(workspaceId, scheduleId, revisionId, expectedVersion, patch, this.audit(actor, request));
  }

  transitionRevision(actor: ActorContext, workspaceId: string, scheduleId: string, revisionId: string, expectedVersion: number, status: ScheduleRevisionStatus, request: RequestContext) {
    if (status === 'PUBLISHED') throw new BadRequestException('SCHEDULE_PUBLISH_ENDPOINT_REQUIRED');
    return this.persistence.transitionRevision(workspaceId, scheduleId, revisionId, expectedVersion, status, this.audit(actor, request));
  }

  publishRevision(actor: ActorContext, workspaceId: string, scheduleId: string, revisionId: string, expectedVersion: number, idempotencyKey: string, request: RequestContext) {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(idempotencyKey)) {
      throw new BadRequestException('SCHEDULE_PUBLISH_IDEMPOTENCY_KEY_INVALID');
    }
    return this.persistence.publishRevision(workspaceId, scheduleId, revisionId, expectedVersion, idempotencyKey, this.audit(actor, request));
  }

  changeAssignments(actor: ActorContext, workspaceId: string, scheduleId: string, revisionId: string, command: ScheduleAssignmentCommand, request: RequestContext) {
    try {
      assertAssignmentCommand(command);
    } catch (error) {
      if (error instanceof ScheduleAssignmentCommandError) throw new BadRequestException(error.code);
      throw error;
    }
    return this.persistence.changeAssignments(workspaceId, scheduleId, revisionId, command, this.audit(actor, request));
  }

  clearRevisionAssignments(actor: ActorContext, workspaceId: string, scheduleId: string, revisionId: string, expectedVersion: number, request: RequestContext) {
    if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1) throw new BadRequestException('SCHEDULE_REVISION_VERSION_INVALID');
    return this.persistence.clearRevisionAssignments(workspaceId, scheduleId, revisionId, expectedVersion, this.audit(actor, request));
  }

  clearRevisionShifts(actor: ActorContext, workspaceId: string, scheduleId: string, revisionId: string, expectedVersion: number, request: RequestContext) {
    if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1) throw new BadRequestException('SCHEDULE_REVISION_VERSION_INVALID');
    return this.persistence.clearRevisionShifts(workspaceId, scheduleId, revisionId, expectedVersion, this.audit(actor, request));
  }

  clearMonthShifts(actor: ActorContext, workspaceId: string, year: number, month: number, request: RequestContext) {
    if (!Number.isSafeInteger(year) || year < 2000 || year > 2100 || !Number.isSafeInteger(month) || month < 1 || month > 12) {
      throw new BadRequestException('SCHEDULE_CALENDAR_RANGE_INVALID');
    }
    return this.persistence.clearMonthShifts(workspaceId, year, month, this.audit(actor, request));
  }

  private validatePeriod(startDate: string, endDate: string): void {
    const start = parseLocalDate(startDate);
    const end = parseLocalDate(endDate);
    if (start > end) throw new BadRequestException('SCHEDULE_PERIOD_INVALID');
  }

  private audit(actor: ActorContext, request: RequestContext) {
    return { actorId: actor.userId, correlationId: request.correlationId, requestId: request.requestId, eventId: randomUUID() };
  }
}

function parseLocalDate(value: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new BadRequestException('SCHEDULE_DATE_INVALID');
  const date = new Date(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) throw new BadRequestException('SCHEDULE_DATE_INVALID');
  return date.getTime();
}

