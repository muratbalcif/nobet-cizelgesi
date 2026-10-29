import { CanActivate, ExecutionContext, ForbiddenException, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { WorkspacesService } from '../../modules/tenancy/application/workspaces.service';
import { WorkspacePermission } from '../../modules/tenancy/domain/access-policy';
import { SessionRequest } from './session.guard';

export const RequireWorkspacePermission = (permission: WorkspacePermission) => SetMetadata('workspacePermission', permission);

@Injectable()
export class WorkspacePermissionGuard implements CanActivate {
  constructor(private readonly reflector: Reflector, private readonly workspaces: WorkspacesService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<SessionRequest>();
    const permission = this.reflector.getAllAndOverride<WorkspacePermission>('workspacePermission', [
      context.getHandler(), context.getClass(),
    ]);
    if (!permission) throw new ForbiddenException('PERMISSION_NOT_DECLARED');
    if (!request.actor) throw new ForbiddenException('AUTH_REQUIRED');
    const workspaceId = request.params.workspaceId;
    if (!workspaceId) throw new ForbiddenException('WORKSPACE_CONTEXT_MISSING');
    await this.workspaces.assertPermission(request.actor.userId, workspaceId, permission);
    return true;
  }
}
