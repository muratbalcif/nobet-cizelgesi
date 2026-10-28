import { Module } from '@nestjs/common';
import { WorkforceService } from './application/workforce.service';
import { WORKFORCE_PERSISTENCE } from './application/workforce-persistence.port';
import { PrismaWorkforcePersistence } from './infrastructure/prisma-workforce-persistence';
import { WorkforceController } from './presentation/workforce.controller';

@Module({
  controllers: [WorkforceController],
  providers: [WorkforceService, { provide: WORKFORCE_PERSISTENCE, useClass: PrismaWorkforcePersistence }],
})
export class WorkforceModule {}
