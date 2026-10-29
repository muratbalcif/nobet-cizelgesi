import { Controller, Get, Param, ParseUUIDPipe, Post, Req } from '@nestjs/common';
import { RequestContext } from '../../../shared/http/request-context';
import { ActorContext } from '../../tenancy/application/actor-context';
import { CurrentActor, WorkspacePermission } from '../../tenancy/presentation/access.decorators';
import { GenerationJobService } from '../application/generation-job.service';

@Controller('workspaces/:workspaceId/generation-jobs')
export class WorkspaceGenerationJobsController {
  constructor(private readonly jobs: GenerationJobService) {}

  @Get(':jobId')
  @WorkspacePermission('schedule:read')
  get(@Param('workspaceId', ParseUUIDPipe) workspaceId: string, @Param('jobId', ParseUUIDPipe) jobId: string) {
    return this.jobs.getInWorkspace(workspaceId, jobId);
  }

  @Post(':jobId/cancel')
  @WorkspacePermission('schedule:generate')
  cancel(
    @CurrentActor() actor: ActorContext,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('jobId', ParseUUIDPipe) jobId: string,
    @Req() request: RequestContext,
  ) {
    return this.jobs.cancelInWorkspace(actor, workspaceId, jobId, request);
  }
}
