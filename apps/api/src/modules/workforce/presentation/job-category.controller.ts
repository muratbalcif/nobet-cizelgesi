import { Body, Controller, Get, Param, Post, Req } from '@nestjs/common';
import { IsString, Length, Matches } from 'class-validator';
import { ActorContext } from '../../tenancy/application/actor-context';
import { CurrentActor, WorkspacePermission } from '../../tenancy/presentation/access.decorators';
import { RequestContext } from '../../../shared/http/request-context';
import { JobCategoryService } from '../application/job-category.service';

class CreateJobCategoryDto {
  @IsString() @Matches(/^[A-Za-z][A-Za-z0-9_]{1,63}$/) code!: string;
  @IsString() @Length(2, 120) displayName!: string;
}

@Controller('workspaces/:workspaceId/job-categories')
@WorkspacePermission('staff:manage')
export class JobCategoryController {
  constructor(private readonly categories: JobCategoryService) {}

  @Get()
  list(@Param('workspaceId') organizationId: string) {
    return this.categories.list(organizationId);
  }

  @Post()
  create(@Param('workspaceId') organizationId: string,
    @CurrentActor() actor: ActorContext,
    @Body() body: CreateJobCategoryDto,
    @Req() request: RequestContext) {
    return this.categories.create(organizationId, actor.userId, body.code, body.displayName, request);
  }
}
