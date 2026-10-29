import { Body, Controller, Param, ParseUUIDPipe, Post, Req } from '@nestjs/common';
import { RequestContext } from '../../../shared/http/request-context';
import { ActorContext } from '../../tenancy/application/actor-context';
import { CurrentActor, WorkspacePermission } from '../../tenancy/presentation/access.decorators';
import { CreateSolverSnapshotService } from '../application/create-solver-snapshot.service';
import { GenerateScheduleDto } from './schedule-generation.dto';

@Controller('workspaces/:workspaceId/schedules/:scheduleId')
export class ScheduleGenerationController {
  constructor(private readonly snapshots: CreateSolverSnapshotService) {}

  @Post('generate')
  @WorkspacePermission('schedule:generate')
  generate(
    @CurrentActor() actor: ActorContext,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('scheduleId', ParseUUIDPipe) scheduleId: string,
    @Body() body: GenerateScheduleDto,
    @Req() request: RequestContext,
  ) {
    return this.snapshots.create(actor, workspaceId, scheduleId, body.revisionId, body.expectedVersion, body.idempotencyKey, request);
  }
}
