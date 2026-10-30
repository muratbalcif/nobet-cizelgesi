import { Body, Controller, Get, Param, Post, Req } from '@nestjs/common';
import { RequestContext } from '../../../shared/http/request-context';
import { ActorContext } from '../../tenancy/application/actor-context';
import { CurrentActor, WorkspacePermission } from '../../tenancy/presentation/access.decorators';
import { RuleSetService } from '../application/rule-set.service';
import { BillingEntitlementsService } from '../../billing/application/billing-entitlements.service';
import { CreateRuleSetVersionDto } from './rule-set.dto';

@Controller('workspaces/:workspaceId/rule-set')
export class RuleSetController {
  constructor(private readonly rules: RuleSetService,
    private readonly billing: BillingEntitlementsService) {}

  @Get()
  @WorkspacePermission('schedule:read')
  current(@Param('workspaceId') workspaceId: string) {
    return this.rules.current(workspaceId);
  }

  @Get('versions')
  @WorkspacePermission('schedule:read')
  history(@Param('workspaceId') workspaceId: string) {
    return this.rules.history(workspaceId);
  }

  @Post('versions')
  @WorkspacePermission('schedule:edit')
  async createVersion(
    @CurrentActor() actor: ActorContext,
    @Param('workspaceId') workspaceId: string,
    @Body() body: CreateRuleSetVersionDto,
    @Req() request: RequestContext,
  ) {
    if (body.requiredQualifications.length > 0) await this.billing.assertFeature(workspaceId, 'rules:advanced');
    return this.rules.createVersion(actor, workspaceId, {
      minimumRestMinutes: body.minimumRestMinutes,
      maximumWorkMinutesPerRolling7Days: body.maximumWorkMinutesPerRolling7Days,
      maximumConsecutiveShiftDays: body.maximumConsecutiveShiftDays,
      fairnessWeights: { weekend: body.fairnessWeights.weekend, night: body.fairnessWeights.night, holiday: body.fairnessWeights.holiday, preference: body.fairnessWeights.preference },
      requiredQualifications: body.requiredQualifications.map(({ profession, skillCode }) => ({ profession, skillCode })),
    }, request);
  }
}
