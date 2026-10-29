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
import { ScheduleFairnessService } from './application/schedule-fairness.service';
import { ScheduleFairnessController } from './presentation/schedule-fairness.controller';
import { PublishedRosterService } from './application/published-roster.service';
import { ScheduleExportService } from './application/schedule-export.service';
import { ScheduleXlsxExportService } from './application/schedule-xlsx-export.service';
import { SCHEDULE_EXPORT_AUDIT, SCHEDULE_EXPORT_SNAPSHOT_QUERY, SCHEDULE_PDF_RENDERER, SCHEDULE_XLSX_RENDERER } from './application/schedule-export.port';
import { PrismaScheduleExportAudit, PrismaScheduleExportSnapshotQuery } from './infrastructure/prisma-schedule-export';
import { SchedulePdfRendererAdapter } from './infrastructure/schedule-pdf-renderer';
import { ScheduleExportController } from './presentation/schedule-export.controller';
import { renderScheduleXlsx } from './infrastructure/schedule-xlsx-renderer';

@Module({
  imports: [WorkforceModule],
  controllers: [ScheduleFairnessController, ScheduleCalendarController, ScheduleExportController, ShiftTypesController, ShiftNeedsController, ShiftPlanController, WorkspaceHolidaysController, ScheduleRevisionsController],
  providers: [
    ShiftPlanService,
    ScheduleRevisionService,
    ScheduleCalendarService,
    ScheduleFairnessService,
    ScheduleExportService,
    PublishedRosterService,
    ScheduleXlsxExportService,
    { provide: SHIFT_PLAN_PERSISTENCE, useClass: PrismaShiftPlanPersistence },
    { provide: SCHEDULE_REVISION_PERSISTENCE, useClass: PrismaScheduleRevisionPersistence },
    { provide: SCHEDULE_CALENDAR_QUERY, useClass: PrismaScheduleCalendarQuery },
    { provide: SCHEDULE_EXPORT_SNAPSHOT_QUERY, useClass: PrismaScheduleExportSnapshotQuery },
    { provide: SCHEDULE_PDF_RENDERER, useClass: SchedulePdfRendererAdapter },
    { provide: SCHEDULE_XLSX_RENDERER, useValue: { render: renderScheduleXlsx } },
    { provide: SCHEDULE_EXPORT_AUDIT, useClass: PrismaScheduleExportAudit },
  ],
})
export class SchedulingModule {}
