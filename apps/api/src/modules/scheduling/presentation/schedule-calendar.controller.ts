import { Controller, Get, Param, Query } from '@nestjs/common';
import { WorkspacePermission } from '../../tenancy/presentation/access.decorators';
import { ScheduleCalendarService } from '../application/schedule-calendar.service';
import { ScheduleCalendarQueryDto } from './schedule-calendar.dto';

@Controller('workspaces/:workspaceId')
export class ScheduleCalendarController {
  constructor(private readonly calendar: ScheduleCalendarService) {}

  // Registered before ScheduleRevisionsController so the fixed "calendar" segment wins over :scheduleId.
  @Get('schedules/calendar')
  @WorkspacePermission('schedule:read')
  readMonth(@Param('workspaceId') workspaceId: string, @Query() query: ScheduleCalendarQueryDto) {
    return this.calendar.readMonth(workspaceId, query.year, query.month);
  }
}
