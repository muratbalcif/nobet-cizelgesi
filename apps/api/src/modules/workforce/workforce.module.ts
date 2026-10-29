import { Module } from '@nestjs/common';
import { WorkforceService } from './application/workforce.service';
import { WORKFORCE_PERSISTENCE } from './application/workforce-persistence.port';
import { PrismaWorkforcePersistence } from './infrastructure/prisma-workforce-persistence';
import { WorkforceController } from './presentation/workforce.controller';
import { EMPLOYEE_IMPORT_PARSER } from './application/employee-import-parser.port';
import { EmployeeFileParserAdapter } from './infrastructure/employee-file-parser';

@Module({
  controllers: [WorkforceController],
  providers: [
    WorkforceService,
    { provide: WORKFORCE_PERSISTENCE, useClass: PrismaWorkforcePersistence },
    { provide: EMPLOYEE_IMPORT_PARSER, useClass: EmployeeFileParserAdapter },
  ],
})
export class WorkforceModule {}
