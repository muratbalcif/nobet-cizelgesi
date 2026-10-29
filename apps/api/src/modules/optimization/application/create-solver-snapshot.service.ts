import { ConflictException, Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { ActorContext } from '../../tenancy/application/actor-context';
import { RequestContext } from '../../../shared/http/request-context';
import { SnapshotAuditContext, SolverSnapshotStore, SOLVER_SNAPSHOT_STORE } from './solver-snapshot.port';

@Injectable()
export class CreateSolverSnapshotService {
  constructor(@Inject(SOLVER_SNAPSHOT_STORE) private readonly store: SolverSnapshotStore) {}

  create(actor: ActorContext, tenantId: string, scheduleId: string, revisionId: string, expectedVersion: number, idempotencyKey: string, request: RequestContext) {
    if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1) throw new ConflictException('SCHEDULE_REVISION_VERSION_CONFLICT');
    const audit: SnapshotAuditContext = {
      actorId: actor.userId,
      correlationId: request.correlationId,
      requestId: request.requestId,
      eventId: randomUUID(),
    };
    return this.store.create(tenantId, scheduleId, revisionId, expectedVersion, idempotencyKey, audit);
  }
}
