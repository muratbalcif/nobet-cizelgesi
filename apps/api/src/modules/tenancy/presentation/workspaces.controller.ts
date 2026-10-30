import { Body, Controller, Get, Param, Post, Req } from '@nestjs/common';
import { RequestContext } from '../../../shared/http/request-context';
import { ActorContext } from '../application/actor-context';
import { WorkspacesService } from '../application/workspaces.service';
import { Authenticated, CurrentActor, WorkspacePermission } from './access.decorators';
import { CreateWorkspaceDto } from './create-workspace.dto';

interface RequestWithContext extends RequestContext {}

@Controller('workspaces')
export class WorkspacesController {
  constructor(private readonly workspaces: WorkspacesService) {}

  @Authenticated()
  @Post()
  create(
    @CurrentActor() actor: ActorContext,
    @Body() body: CreateWorkspaceDto,
    @Req() request: RequestWithContext,
  ) {
    return this.workspaces.create(actor, body, request);
  }

  @Authenticated()
  @Get('industries')
  industries() {
    return this.workspaces.industries();
  }

  @Authenticated()
  @Get()
  list(@CurrentActor() actor: ActorContext) {
    return this.workspaces.list(actor);
  }

  @WorkspacePermission('schedule:read')
  @Get(':workspaceId')
  detail(@CurrentActor() actor: ActorContext, @Param('workspaceId') workspaceId: string) {
    return this.workspaces.detail(actor, workspaceId);
  }

  @WorkspacePermission('schedule:read')
  @Get(':workspaceId/dashboard')
  dashboard(@CurrentActor() actor: ActorContext, @Param('workspaceId') workspaceId: string) {
    return this.workspaces.dashboard(actor, workspaceId);
  }
}
