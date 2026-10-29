import { Body, Controller, Get, Param, Post, Req } from '@nestjs/common';
import { RequestContext } from '../../../shared/http/request-context';
import { ActorContext } from '../../tenancy/application/actor-context';
import { CurrentActor, WorkspacePermission } from '../../tenancy/presentation/access.decorators';
import { RuleSetService } from '../application/rule-set.service';
import { CreateRuleSetVersionDto } from './rule-set.dto';

@Controller('workspaces/:workspaceId/rule-set')
export class RuleSetController {
  constructor(private readonly rules: RuleSetService) {}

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
  createVersion(
    @CurrentActor() actor: ActorContext,
    @Param('workspaceId') workspaceId: string,
    @Body() body: CreateRuleSetVersionDto,
    @Req() request: RequestContext,
  ) {
    return this.rules.createVersion(actor, workspaceId, {
      minimumRestMinutes: body.minimumRestMinutes,
      maximumWorkMinutesPerRolling7Days: body.maximumWorkMinutesPerRolling7Days,
      maximumConsecutiveShiftDays: body.maximumConsecutiveShiftDays,
      fairnessWeights: { weekend: body.fairnessWeights.weekend, night: body.fairnessWeights.night, holiday: body.fairnessWeights.holiday, preference: body.fairnessWeights.preference },
      requiredQualifications: body.requiredQualifications.map(({ profession, skillCode }) => ({ profession, skillCode })),
    }, request);
  }
}
