import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query, Req } from '@nestjs/common';
import { ActorContext } from '../../tenancy/application/actor-context';
import { CurrentActor, WorkspacePermission } from '../../tenancy/presentation/access.decorators';
import { RequestContext } from '../../../shared/http/request-context';
import { ScheduleRevisionService } from '../application/schedule-revision.service';
import {
  CreateScheduleDto,
  AssignmentCommandDto,
  ClearRevisionAssignmentsDto,
  ClearScheduleCalendarDto,
  ClearRevisionShiftsDto,
  CompareScheduleRevisionsDto,
  ForkScheduleRevisionDto,
  PublishScheduleRevisionDto,
  PrepareScheduleShiftsDto,
  ScheduleRevisionPageDto,
  TransitionScheduleRevisionDto,
  UpdateScheduleRevisionDto,
} from './schedule-revision.dto';

@Controller('workspaces/:workspaceId')
export class ScheduleRevisionsController {
  constructor(private readonly revisions: ScheduleRevisionService) {}

  @Post('schedules')
  @WorkspacePermission('schedule:edit')
  createSchedule(@CurrentActor() actor: ActorContext, @Param('workspaceId') workspaceId: string, @Body() body: CreateScheduleDto, @Req() request: RequestContext) {
    return this.revisions.createSchedule(actor, workspaceId, body, request);
  }

  @Patch('schedules/calendar/clear')
  @WorkspacePermission('schedule:edit')
  clearCalendarMonth(@CurrentActor() actor: ActorContext, @Param('workspaceId') workspaceId: string,
    @Body() body: ClearScheduleCalendarDto, @Req() request: RequestContext) {
    return this.revisions.clearMonthShifts(actor, workspaceId, body.year, body.month, request);
  }

  @Post('schedules/:scheduleId/revisions/:revisionId/prepare-shifts')
  @WorkspacePermission('schedule:edit')
  prepareShifts(@CurrentActor() actor: ActorContext, @Param('workspaceId') workspaceId: string,
    @Param('scheduleId', ParseUUIDPipe) scheduleId: string, @Param('revisionId', ParseUUIDPipe) revisionId: string,
    @Body() body: PrepareScheduleShiftsDto, @Req() request: RequestContext) {
    return this.revisions.prepareDraftShifts(actor, workspaceId, scheduleId, revisionId, body.expectedVersion, request);
  }

  @Get('schedules/:scheduleId')
  @WorkspacePermission('schedule:read')
  getSchedule(@Param('workspaceId') workspaceId: string, @Param('scheduleId', ParseUUIDPipe) scheduleId: string) {
    return this.revisions.getSchedule(workspaceId, scheduleId);
  }

  @Get('schedules/:scheduleId/revisions')
  @WorkspacePermission('schedule:read')
  listRevisions(@Param('workspaceId') workspaceId: string, @Param('scheduleId', ParseUUIDPipe) scheduleId: string,
    @Query() query: ScheduleRevisionPageDto) {
    return this.revisions.listRevisions(workspaceId, scheduleId, query.page, query.pageSize);
  }

  @Get('schedules/:scheduleId/revisions/compare')
  @WorkspacePermission('schedule:read')
  compareRevisions(@Param('workspaceId') workspaceId: string, @Param('scheduleId', ParseUUIDPipe) scheduleId: string,
    @Query() query: CompareScheduleRevisionsDto) {
    return this.revisions.compareRevisions(workspaceId, scheduleId, query.baseRevisionId, query.targetRevisionId);
  }

  @Post('schedules/:scheduleId/revisions')
  @WorkspacePermission('schedule:edit')
  forkRevision(@CurrentActor() actor: ActorContext, @Param('workspaceId') workspaceId: string, @Param('scheduleId', ParseUUIDPipe) scheduleId: string, @Body() body: ForkScheduleRevisionDto, @Req() request: RequestContext) {
    return this.revisions.forkPublishedRevision(actor, workspaceId, scheduleId, body.sourceRevisionId, body.expectedVersion, request);
  }

  @Patch('schedules/:scheduleId/revisions/:revisionId')
  @WorkspacePermission('schedule:edit')
  updateDraft(@CurrentActor() actor: ActorContext, @Param('workspaceId') workspaceId: string, @Param('scheduleId', ParseUUIDPipe) scheduleId: string, @Param('revisionId', ParseUUIDPipe) revisionId: string, @Body() body: UpdateScheduleRevisionDto, @Req() request: RequestContext) {
    return this.revisions.updateDraftRevision(actor, workspaceId, scheduleId, revisionId, body.expectedVersion, body, request);
  }

  @Patch('schedules/:scheduleId/revisions/:revisionId/assignments')
  @WorkspacePermission('schedule:edit')
  changeAssignments(@CurrentActor() actor: ActorContext, @Param('workspaceId') workspaceId: string,
    @Param('scheduleId', ParseUUIDPipe) scheduleId: string, @Param('revisionId', ParseUUIDPipe) revisionId: string,
    @Body() body: AssignmentCommandDto, @Req() request: RequestContext) {
    return this.revisions.changeAssignments(actor, workspaceId, scheduleId, revisionId, body, request);
  }

  @Patch('schedules/:scheduleId/revisions/:revisionId/assignments/clear')
  @WorkspacePermission('schedule:edit')
  clearRevisionAssignments(@CurrentActor() actor: ActorContext, @Param('workspaceId') workspaceId: string,
    @Param('scheduleId', ParseUUIDPipe) scheduleId: string, @Param('revisionId', ParseUUIDPipe) revisionId: string,
    @Body() body: ClearRevisionAssignmentsDto, @Req() request: RequestContext) {
    return this.revisions.clearRevisionAssignments(actor, workspaceId, scheduleId, revisionId, body.expectedVersion, request);
  }

  @Patch('schedules/:scheduleId/revisions/:revisionId/shifts/clear')
  @WorkspacePermission('schedule:edit')
  clearRevisionShifts(@CurrentActor() actor: ActorContext, @Param('workspaceId') workspaceId: string,
    @Param('scheduleId', ParseUUIDPipe) scheduleId: string, @Param('revisionId', ParseUUIDPipe) revisionId: string,
    @Body() body: ClearRevisionShiftsDto, @Req() request: RequestContext) {
    return this.revisions.clearRevisionShifts(actor, workspaceId, scheduleId, revisionId, body.expectedVersion, request);
  }

  @Post('schedules/:scheduleId/revisions/:revisionId/transitions')
  @WorkspacePermission('schedule:edit')
  transition(@CurrentActor() actor: ActorContext, @Param('workspaceId') workspaceId: string, @Param('scheduleId', ParseUUIDPipe) scheduleId: string, @Param('revisionId', ParseUUIDPipe) revisionId: string, @Body() body: TransitionScheduleRevisionDto, @Req() request: RequestContext) {
    return this.revisions.transitionRevision(actor, workspaceId, scheduleId, revisionId, body.expectedVersion, body.status, request);
  }

  @Post('schedules/:scheduleId/revisions/:revisionId/publish')
  @WorkspacePermission('schedule:publish')
  publish(@CurrentActor() actor: ActorContext, @Param('workspaceId') workspaceId: string, @Param('scheduleId', ParseUUIDPipe) scheduleId: string, @Param('revisionId', ParseUUIDPipe) revisionId: string, @Body() body: PublishScheduleRevisionDto, @Req() request: RequestContext) {
    return this.revisions.publishRevision(actor, workspaceId, scheduleId, revisionId, body.expectedVersion, body.idempotencyKey, request);
  }
}
