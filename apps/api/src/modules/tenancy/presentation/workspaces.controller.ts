import { Body, Controller, Get, Headers, Param, Post, UseGuards } from '@nestjs/common';
import { SessionGuard } from '../../../shared/security/session.guard';
import { WorkspacePermissionGuard, RequireWorkspacePermission } from '../../../shared/security/workspace-permission.guard';
import { WorkspacesService } from '../application/workspaces.service';

@Controller('workspaces')
@UseGuards(SessionGuard)
export class WorkspacesController {
  constructor(private readonly workspaces: WorkspacesService) {}

  @Post()
  create(@Headers('authorization') authorization: string | undefined, @Body() body: unknown) {
    return this.workspaces.create(authorization, body);
  }

  @Get()
  list(@Headers('authorization') authorization?: string) {
    return this.workspaces.list(authorization);
  }

  @Get(':workspaceId')
  @RequireWorkspacePermission('schedule:read')
  @UseGuards(WorkspacePermissionGuard)
  detail(@Headers('authorization') authorization: string | undefined, @Param('workspaceId') workspaceId: string) {
    return this.workspaces.detail(authorization, workspaceId);
  }
}
