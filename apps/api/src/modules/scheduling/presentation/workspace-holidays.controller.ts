import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Req } from '@nestjs/common';
import { RequestContext } from '../../../shared/http/request-context';
import { ActorContext } from '../../tenancy/application/actor-context';
import { CurrentActor, WorkspacePermission } from '../../tenancy/presentation/access.decorators';
import { ShiftPlanService } from '../application/shift-plan.service';
import { CreateWorkspaceHolidayDto, SetActiveDto, UpdateWorkspaceHolidayDto } from './shift-plan.dto';

@Controller('workspaces/:workspaceId/holidays')
export class WorkspaceHolidaysController {
  constructor(private readonly shiftPlan: ShiftPlanService) {}

  @Get()
  @WorkspacePermission('schedule:read')
  list(@Param('workspaceId') workspaceId: string) {
    return this.shiftPlan.listHolidays(workspaceId);
  }

  @Post()
  @WorkspacePermission('schedule:edit')
  create(@CurrentActor() actor: ActorContext, @Param('workspaceId') workspaceId: string, @Body() body: CreateWorkspaceHolidayDto, @Req() request: RequestContext) {
    return this.shiftPlan.createHoliday(actor, workspaceId, body, request);
  }

  @Patch(':holidayId')
  @WorkspacePermission('schedule:edit')
  update(@CurrentActor() actor: ActorContext, @Param('workspaceId') workspaceId: string, @Param('holidayId', ParseUUIDPipe) id: string, @Body() body: UpdateWorkspaceHolidayDto, @Req() request: RequestContext) {
    return this.shiftPlan.updateHoliday(actor, workspaceId, id, body, request);
  }

  @Patch(':holidayId/active')
  @WorkspacePermission('schedule:edit')
  setActive(@CurrentActor() actor: ActorContext, @Param('workspaceId') workspaceId: string, @Param('holidayId', ParseUUIDPipe) id: string, @Body() body: SetActiveDto, @Req() request: RequestContext) {
    return this.shiftPlan.setHolidayActive(actor, workspaceId, id, body.active, request);
  }
}
