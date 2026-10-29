import { Controller, Get, Param, ParseUUIDPipe, Post, Req } from '@nestjs/common';
import { RequestContext } from '../../../shared/http/request-context';
import { ActorContext } from '../../tenancy/application/actor-context';
import { CurrentActor, WorkspacePermission } from '../../tenancy/presentation/access.decorators';
import { GenerationJobService } from '../application/generation-job.service';

@Controller('workspaces/:workspaceId/schedules/:scheduleId/revisions/:revisionId/generation-jobs')
export class GenerationJobsController {
  constructor(private readonly jobs: GenerationJobService) {}

  @Get(':jobId')
  @WorkspacePermission('schedule:read')
  get(@Param('workspaceId', ParseUUIDPipe) workspaceId: string, @Param('scheduleId', ParseUUIDPipe) scheduleId: string,
    @Param('revisionId', ParseUUIDPipe) revisionId: string, @Param('jobId', ParseUUIDPipe) jobId: string) {
    return this.jobs.get(workspaceId, scheduleId, revisionId, jobId);
  }

  @Post(':jobId/cancel')
  @WorkspacePermission('schedule:generate')
  cancel(@CurrentActor() actor: ActorContext, @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('scheduleId', ParseUUIDPipe) scheduleId: string, @Param('revisionId', ParseUUIDPipe) revisionId: string,
    @Param('jobId', ParseUUIDPipe) jobId: string, @Req() request: RequestContext) {
    return this.jobs.cancel(actor, workspaceId, scheduleId, revisionId, jobId, request);
  }

  @Post(':jobId/retry')
  @WorkspacePermission('schedule:generate')
  retry(@CurrentActor() actor: ActorContext, @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('scheduleId', ParseUUIDPipe) scheduleId: string, @Param('revisionId', ParseUUIDPipe) revisionId: string,
    @Param('jobId', ParseUUIDPipe) jobId: string, @Req() request: RequestContext) {
    return this.jobs.retry(actor, workspaceId, scheduleId, revisionId, jobId, request);
  }
}
