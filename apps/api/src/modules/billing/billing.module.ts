import { Global, Module } from '@nestjs/common';
import { DatabaseModule } from '../../shared/database/database.module';
import { BillingEntitlementsService } from './application/billing-entitlements.service';
import { BillingController } from './presentation/billing.controller';

@Global()
@Module({
  imports: [DatabaseModule],
  controllers: [BillingController],
  providers: [BillingEntitlementsService],
  exports: [BillingEntitlementsService],
})
export class BillingModule {}
