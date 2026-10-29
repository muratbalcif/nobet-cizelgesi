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

@Module({
  controllers: [ShiftTypesController, ShiftNeedsController, ShiftPlanController, WorkspaceHolidaysController, ScheduleRevisionsController],
  providers: [
    ShiftPlanService,
    ScheduleRevisionService,
    { provide: SHIFT_PLAN_PERSISTENCE, useClass: PrismaShiftPlanPersistence },
    { provide: SCHEDULE_REVISION_PERSISTENCE, useClass: PrismaScheduleRevisionPersistence },
  ],
})
export class SchedulingModule {}
