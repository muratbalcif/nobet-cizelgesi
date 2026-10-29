import { Body, Controller, Headers, Param, ParseUUIDPipe, Post, Req, UnauthorizedException } from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';
import { Public } from '../../../shared/security/public.decorator';
import { RequestContext } from '../../../shared/http/request-context';
import { ActorContext } from '../../tenancy/application/actor-context';
import { CurrentActor, WorkspacePermission } from '../../tenancy/presentation/access.decorators';
import { CreateSolverSnapshotService } from '../application/create-solver-snapshot.service';
import { SolverSnapshotStore, SOLVER_SNAPSHOT_STORE } from '../application/solver-snapshot.port';
import { Inject } from '@nestjs/common';
import { CreateSolverSnapshotDto } from './solver-snapshot.dto';

@Controller()
export class SolverSnapshotsController {
  constructor(
    private readonly createSnapshot: CreateSolverSnapshotService,
    @Inject(SOLVER_SNAPSHOT_STORE) private readonly store: SolverSnapshotStore,
  ) {}

  @Post('workspaces/:workspaceId/schedules/:scheduleId/revisions/:revisionId/solver-snapshots')
  @WorkspacePermission('schedule:generate')
  create(
    @CurrentActor() actor: ActorContext,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('scheduleId', ParseUUIDPipe) scheduleId: string,
    @Param('revisionId', ParseUUIDPipe) revisionId: string,
    @Body() body: CreateSolverSnapshotDto,
    @Req() request: RequestContext,
  ) {
    return this.createSnapshot.create(actor, workspaceId, scheduleId, revisionId, body.expectedVersion, body.idempotencyKey, request);
  }

  @Post('internal/solver-snapshots/:jobId/read')
  @Public()
  async readForWorker(@Param('jobId', ParseUUIDPipe) jobId: string, @Headers('authorization') authorization: string | undefined, @Body() body: { snapshotHash?: string }) {
    const configured = process.env.SOLVER_WORKER_TOKEN;
    const provided = authorization?.startsWith('Bearer ') ? authorization.slice(7) : '';
    if (!configured || Buffer.byteLength(configured) < 32 || !constantTimeEqual(configured, provided) || typeof body?.snapshotHash !== 'string') {
      throw new UnauthorizedException('SOLVER_WORKER_UNAUTHORIZED');
    }
    return this.store.getForWorker(jobId, body.snapshotHash);
  }
}

function constantTimeEqual(expected: string, actual: string): boolean {
  const left = Buffer.from(expected, 'utf8');
  const right = Buffer.from(actual, 'utf8');
  return left.length === right.length && timingSafeEqual(left, right);
}
