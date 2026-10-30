import { Body, Controller, Get, Param, Post, Req } from '@nestjs/common';
import { IsInt, IsObject, IsOptional, IsString, Matches, Min } from 'class-validator';
import { ActorContext } from '../../tenancy/application/actor-context';
import { CurrentActor, WorkspacePermission } from '../../tenancy/presentation/access.decorators';
import { RequestContext } from '../../../shared/http/request-context';
import { BillingEntitlementsService } from '../../billing/application/billing-entitlements.service';
import { RuleProfileService } from '../application/rule-profile.service';

class SelectRuleTemplateDto {
  @IsString()
  @Matches(/^[A-Z][A-Z0-9_]{1,63}$/)
  templateCode!: string;

  @IsInt()
  @Min(1)
  templateVersion!: number;

  @IsOptional()
  @IsObject()
  overrides?: Record<string,unknown>;

  @IsOptional()
  @IsInt()
  @Min(0)
  expectedVersion?: number;
}

@Controller('workspaces/:workspaceId/rule-profiles')
export class RuleProfileController {
  constructor(private readonly profiles:RuleProfileService,
    private readonly billing:BillingEntitlementsService) {}

  @Get('templates')
  @WorkspacePermission('schedule:read')
  templates(@Param('workspaceId') workspaceId:string) {
    return this.profiles.templates(workspaceId);
  }

  @Get()
  @WorkspacePermission('schedule:read')
  current(@Param('workspaceId') workspaceId:string) {
    return this.profiles.current(workspaceId);
  }

  @Get('versions')
  @WorkspacePermission('schedule:read')
  history(@Param('workspaceId') workspaceId:string) {
    return this.profiles.history(workspaceId);
  }

  @Post('versions')
  @WorkspacePermission('schedule:edit')
  async selectTemplate(@Param('workspaceId') workspaceId:string,
    @CurrentActor() actor:ActorContext,
    @Body() body:SelectRuleTemplateDto, @Req() request:RequestContext) {
    await this.billing.assertFeature(workspaceId,'rules:advanced');
    return this.profiles.create(workspaceId,actor.userId,body,request);
  }
}
