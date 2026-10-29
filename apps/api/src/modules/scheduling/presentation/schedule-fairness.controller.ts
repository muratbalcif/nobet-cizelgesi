import { Controller, Get, Param, Query } from '@nestjs/common';
import { WorkspacePermission } from '../../tenancy/presentation/access.decorators';
import { ScheduleCalendarQueryDto } from './schedule-calendar.dto';
import { ScheduleFairnessService } from '../application/schedule-fairness.service';

@Controller('workspaces/:workspaceId')
export class ScheduleFairnessController {
  constructor(private readonly fairness: ScheduleFairnessService) {}

  @Get('schedules/fairness')
  @WorkspacePermission('schedule:read')
  readMonth(@Param('workspaceId') workspaceId:string,@Query() query:ScheduleCalendarQueryDto) {
    return this.fairness.readMonth(workspaceId,query.year,query.month);
  }
}
