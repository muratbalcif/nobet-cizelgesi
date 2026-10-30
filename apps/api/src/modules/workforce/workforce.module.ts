import { Module } from '@nestjs/common';
import { JobCategoryService } from './application/job-category.service';
import { JobCategoryController } from './presentation/job-category.controller';
import { WorkforceService } from './application/workforce.service';
import { WORKFORCE_PERSISTENCE } from './application/workforce-persistence.port';
import { PrismaWorkforcePersistence } from './infrastructure/prisma-workforce-persistence';
import { WorkforceController } from './presentation/workforce.controller';
import { EMPLOYEE_IMPORT_PARSER } from './application/employee-import-parser.port';
import { EmployeeFileParserAdapter } from './infrastructure/employee-file-parser';
import { WORKFORCE_CALENDAR_DIRECTORY } from './application/workforce-calendar-directory.port';
import { PrismaWorkforceCalendarDirectory } from './infrastructure/prisma-workforce-calendar-directory';

@Module({
  controllers: [WorkforceController, JobCategoryController],
  providers: [
    WorkforceService,
    JobCategoryService,
    { provide: WORKFORCE_PERSISTENCE, useClass: PrismaWorkforcePersistence },
    { provide: EMPLOYEE_IMPORT_PARSER, useClass: EmployeeFileParserAdapter },
    { provide: WORKFORCE_CALENDAR_DIRECTORY, useClass: PrismaWorkforceCalendarDirectory },
  ],
  exports: [WORKFORCE_CALENDAR_DIRECTORY],
})
export class WorkforceModule {}
