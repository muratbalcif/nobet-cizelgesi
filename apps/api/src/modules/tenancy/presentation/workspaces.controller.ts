import { Body, Controller, Get, Headers, Param, Post } from '@nestjs/common';
import { WorkspacesService } from '../application/workspaces.service';

@Controller('workspaces')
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
  detail(@Headers('authorization') authorization: string | undefined, @Param('workspaceId') workspaceId: string) {
    return this.workspaces.detail(authorization, workspaceId);
  }
}
