import { Global, Module } from '@nestjs/common';
import { DatabaseModule } from '../../shared/database/database.module';
import { BillingEntitlementsService } from './application/billing-entitlements.service';
import { BillingEventProcessor } from './application/billing-event-processor.service';
import { BillingController } from './presentation/billing.controller';

@Global()
@Module({
  imports: [DatabaseModule],
  controllers: [BillingController],
  providers: [BillingEntitlementsService, BillingEventProcessor],
  exports: [BillingEntitlementsService, BillingEventProcessor],
})
export class BillingModule {}
