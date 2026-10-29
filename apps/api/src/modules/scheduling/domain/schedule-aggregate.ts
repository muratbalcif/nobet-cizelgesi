import { assertRevisionTransition, ScheduleRevisionStatus } from './schedule-status';

export interface ScheduleRevisionState {
  readonly id: string;
  readonly scheduleId: string;
  readonly organizationId: string;
  readonly revisionNumber: number;
  readonly status: ScheduleRevisionStatus;
  readonly version: number;
  readonly startDate: string;
  readonly endDate: string;
}

export function assertExpectedVersion(revision: ScheduleRevisionState, expectedVersion: number): void {
  if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1 || revision.version !== expectedVersion) {
    throw new Error('SCHEDULE_REVISION_VERSION_CONFLICT');
  }
}

export function assertDraftRevisionForUpdate(revision: ScheduleRevisionState, expectedVersion: number): void {
  assertExpectedVersion(revision, expectedVersion);
  if (revision.status !== 'DRAFT') throw new Error('SCHEDULE_REVISION_IMMUTABLE');
}

export function transitionRevision<T extends ScheduleRevisionState>(
  revision: T,
  expectedVersion: number,
  status: ScheduleRevisionStatus,
): T {
  assertExpectedVersion(revision, expectedVersion);
  assertRevisionTransition(revision.status, status);
  return Object.freeze({ ...revision, status, version: revision.version + 1 });
}

export function forkPublishedRevision<T extends ScheduleRevisionState>(
  source: T,
  expectedVersion: number,
  id: string,
  revisionNumber: number,
): T {
  assertExpectedVersion(source, expectedVersion);
  if (source.status !== 'PUBLISHED') throw new Error('SCHEDULE_REVISION_SOURCE_NOT_PUBLISHED');
  if (!id || !Number.isSafeInteger(revisionNumber) || revisionNumber <= source.revisionNumber) {
    throw new Error('SCHEDULE_REVISION_NUMBER_INVALID');
  }
  return Object.freeze({ ...source, id, revisionNumber, status: 'DRAFT', version: 1 });
}
