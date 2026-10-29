import { Controller, Get, Param, Query } from '@nestjs/common';
import { WorkspacePermission } from '../../tenancy/presentation/access.decorators';
import { ShiftPlanService } from '../application/shift-plan.service';
import { ShiftPlanRangeDto } from './shift-plan.dto';

@Controller('workspaces/:workspaceId/shift-plan')
export class ShiftPlanController {
  constructor(private readonly shiftPlan: ShiftPlanService) {}

  @Get('daily-needs')
  @WorkspacePermission('schedule:read')
  dailyNeeds(@Param('workspaceId') workspaceId: string, @Query() query: ShiftPlanRangeDto) {
    return this.shiftPlan.dailyNeeds(workspaceId, query.from, query.to);
  }
}
