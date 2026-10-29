import { Module } from '@nestjs/common';
import { AVAILABILITY_PERSISTENCE } from './application/availability-persistence.port';
import { AvailabilityService } from './application/availability.service';
import { PrismaAvailabilityPersistence } from './infrastructure/prisma-availability-persistence';
import { AvailabilityController } from './presentation/availability.controller';

@Module({
  controllers: [AvailabilityController],
  providers: [
    AvailabilityService,
    { provide: AVAILABILITY_PERSISTENCE, useClass: PrismaAvailabilityPersistence },
  ],
})
export class AvailabilityModule {}
