import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Req } from '@nestjs/common';
import { RequestContext } from '../../../shared/http/request-context';
import { ActorContext } from '../../tenancy/application/actor-context';
import { CurrentActor, WorkspacePermission } from '../../tenancy/presentation/access.decorators';
import { ShiftPlanService } from '../application/shift-plan.service';
import { CreateShiftTypeDto, SetActiveDto, UpdateShiftTypeDto } from './shift-plan.dto';

@Controller('workspaces/:workspaceId/shift-types')
export class ShiftTypesController {
  constructor(private readonly shiftPlan: ShiftPlanService) {}

  @Get()
  @WorkspacePermission('schedule:read')
  list(@Param('workspaceId') workspaceId: string) {
    return this.shiftPlan.listShiftTypes(workspaceId);
  }

  @Post()
  @WorkspacePermission('schedule:edit')
  create(@CurrentActor() actor: ActorContext, @Param('workspaceId') workspaceId: string, @Body() body: CreateShiftTypeDto, @Req() request: RequestContext) {
    return this.shiftPlan.createShiftType(actor, workspaceId, body, request);
  }

  @Patch(':shiftTypeId')
  @WorkspacePermission('schedule:edit')
  update(@CurrentActor() actor: ActorContext, @Param('workspaceId') workspaceId: string, @Param('shiftTypeId', ParseUUIDPipe) id: string, @Body() body: UpdateShiftTypeDto, @Req() request: RequestContext) {
    return this.shiftPlan.updateShiftType(actor, workspaceId, id, body, request);
  }

  @Patch(':shiftTypeId/active')
  @WorkspacePermission('schedule:edit')
  setActive(@CurrentActor() actor: ActorContext, @Param('workspaceId') workspaceId: string, @Param('shiftTypeId', ParseUUIDPipe) id: string, @Body() body: SetActiveDto, @Req() request: RequestContext) {
    return this.shiftPlan.setShiftTypeActive(actor, workspaceId, id, body.active, request);
  }
}
