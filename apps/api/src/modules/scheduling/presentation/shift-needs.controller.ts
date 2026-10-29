import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query, Req } from '@nestjs/common';
import { RequestContext } from '../../../shared/http/request-context';
import { ActorContext } from '../../tenancy/application/actor-context';
import { CurrentActor, WorkspacePermission } from '../../tenancy/presentation/access.decorators';
import { ShiftPlanService } from '../application/shift-plan.service';
import { CreateShiftNeedRuleDto, SetActiveDto, UpdateShiftNeedRuleDto } from './shift-plan.dto';

@Controller('workspaces/:workspaceId/shift-needs')
export class ShiftNeedsController {
  constructor(private readonly shiftPlan: ShiftPlanService) {}

  @Get('rules')
  @WorkspacePermission('schedule:read')
  listRules(@Param('workspaceId') workspaceId: string) {
    return this.shiftPlan.listNeedRules(workspaceId);
  }

  @Post('rules')
  @WorkspacePermission('schedule:edit')
  createRule(@CurrentActor() actor: ActorContext, @Param('workspaceId') workspaceId: string, @Body() body: CreateShiftNeedRuleDto, @Req() request: RequestContext) {
    return this.shiftPlan.createNeedRule(actor, workspaceId, body, request);
  }

  @Patch('rules/:ruleId')
  @WorkspacePermission('schedule:edit')
  updateRule(@CurrentActor() actor: ActorContext, @Param('workspaceId') workspaceId: string, @Param('ruleId', ParseUUIDPipe) id: string, @Body() body: UpdateShiftNeedRuleDto, @Req() request: RequestContext) {
    return this.shiftPlan.updateNeedRule(actor, workspaceId, id, body, request);
  }

  @Patch('rules/:ruleId/active')
  @WorkspacePermission('schedule:edit')
  setRuleActive(@CurrentActor() actor: ActorContext, @Param('workspaceId') workspaceId: string, @Param('ruleId', ParseUUIDPipe) id: string, @Body() body: SetActiveDto, @Req() request: RequestContext) {
    return this.shiftPlan.setNeedRuleActive(actor, workspaceId, id, body.active, request);
  }
}
