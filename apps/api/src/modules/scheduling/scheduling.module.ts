import { Module } from '@nestjs/common';
import { SHIFT_PLAN_PERSISTENCE } from './application/shift-plan-persistence.port';
import { ShiftPlanService } from './application/shift-plan.service';
import { ScheduleRevisionService } from './application/schedule-revision.service';
import { SCHEDULE_REVISION_PERSISTENCE } from './application/schedule-revision-persistence.port';
import { PrismaShiftPlanPersistence } from './infrastructure/prisma-shift-plan-persistence';
import { PrismaScheduleRevisionPersistence } from './infrastructure/prisma-schedule-revision-persistence';
import { ShiftNeedsController } from './presentation/shift-needs.controller';
import { ShiftPlanController } from './presentation/shift-plan.controller';
import { ShiftTypesController } from './presentation/shift-types.controller';
import { WorkspaceHolidaysController } from './presentation/workspace-holidays.controller';
import { ScheduleRevisionsController } from './presentation/schedule-revisions.controller';
import { ScheduleCalendarController } from './presentation/schedule-calendar.controller';
import { ScheduleCalendarService } from './application/schedule-calendar.service';
import { SCHEDULE_CALENDAR_QUERY } from './application/schedule-calendar-query.port';
import { PrismaScheduleCalendarQuery } from './infrastructure/prisma-schedule-calendar-query';
import { WorkforceModule } from '../workforce/workforce.module';

@Module({
  imports: [WorkforceModule],
  controllers: [ScheduleCalendarController, ShiftTypesController, ShiftNeedsController, ShiftPlanController, WorkspaceHolidaysController, ScheduleRevisionsController],
  providers: [
    ShiftPlanService,
    ScheduleRevisionService,
    ScheduleCalendarService,
    { provide: SHIFT_PLAN_PERSISTENCE, useClass: PrismaShiftPlanPersistence },
    { provide: SCHEDULE_REVISION_PERSISTENCE, useClass: PrismaScheduleRevisionPersistence },
    { provide: SCHEDULE_CALENDAR_QUERY, useClass: PrismaScheduleCalendarQuery },
  ],
})
export class SchedulingModule {}
