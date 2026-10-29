import { Module } from '@nestjs/common';
import { SHIFT_PLAN_PERSISTENCE } from './application/shift-plan-persistence.port';
import { ShiftPlanService } from './application/shift-plan.service';
import { PrismaShiftPlanPersistence } from './infrastructure/prisma-shift-plan-persistence';
import { ShiftNeedsController } from './presentation/shift-needs.controller';
import { ShiftPlanController } from './presentation/shift-plan.controller';
import { ShiftTypesController } from './presentation/shift-types.controller';
import { WorkspaceHolidaysController } from './presentation/workspace-holidays.controller';

@Module({
  controllers: [ShiftTypesController, ShiftNeedsController, ShiftPlanController, WorkspaceHolidaysController],
  providers: [ShiftPlanService, { provide: SHIFT_PLAN_PERSISTENCE, useClass: PrismaShiftPlanPersistence }],
})
export class SchedulingModule {}
