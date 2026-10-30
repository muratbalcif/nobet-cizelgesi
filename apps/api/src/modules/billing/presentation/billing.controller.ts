import { Controller, Get, Param } from '@nestjs/common';
import { WorkspacePermission } from '../../tenancy/presentation/access.decorators';
import { BillingEntitlementsService } from '../application/billing-entitlements.service';

@Controller('workspaces/:workspaceId/billing')
export class BillingController {
  constructor(private readonly billing: BillingEntitlementsService) {}

  @Get()
  @WorkspacePermission('workspace:manage')
  report(@Param('workspaceId') workspaceId: string) {
    return this.billing.report(workspaceId);
  }
}
