import { Module } from '@nestjs/common';
import { TEMPORARY_STAFFING_PERSISTENCE } from './application/temporary-staffing-persistence.port';
import { TemporaryStaffingService } from './application/temporary-staffing.service';
import { PrismaTemporaryStaffingPersistence } from './infrastructure/prisma-temporary-staffing-persistence';
import { TemporaryStaffingController } from './presentation/temporary-staffing.controller';

@Module({
  controllers: [TemporaryStaffingController],
  providers: [TemporaryStaffingService, { provide: TEMPORARY_STAFFING_PERSISTENCE, useClass: PrismaTemporaryStaffingPersistence }],
})
export class TemporaryStaffingModule {}
