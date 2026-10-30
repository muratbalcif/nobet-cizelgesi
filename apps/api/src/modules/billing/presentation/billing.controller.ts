import { Controller, Get, Param } from '@nestjs/common';
import { CurrentActor, WorkspacePermission } from '../../tenancy/presentation/access.decorators';
import { ActorContext } from '../../tenancy/application/actor-context';
import { BillingEntitlementsService } from '../application/billing-entitlements.service';

@Controller('workspaces/:workspaceId/billing')
export class BillingController {
  constructor(private readonly billing: BillingEntitlementsService) {}

  @Get()
  @WorkspacePermission('workspace:manage')
  report(@Param('workspaceId') workspaceId: string, @CurrentActor() actor: ActorContext) {
    return this.billing.report(workspaceId, actor.userId);
  }
}
