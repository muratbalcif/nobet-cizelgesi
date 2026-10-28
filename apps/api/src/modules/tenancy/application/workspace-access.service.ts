import { ForbiddenException, Inject, Injectable } from '@nestjs/common';
import { ActorContext } from './actor-context';
import { WorkspacePermission, mayAccess, permissionsForRole } from '../domain/access-policy';
import { WORKSPACE_PERSISTENCE, WorkspacePersistence } from './workspace-persistence.port';

@Injectable()
export class WorkspaceAccessService {
  constructor(@Inject(WORKSPACE_PERSISTENCE) private readonly workspaces: WorkspacePersistence) {}

  async authorize(userId: string, organizationId: string, permission: WorkspacePermission): Promise<ActorContext> {
    const membership = await this.workspaces.findMembership(userId, organizationId);
    if (!membership || !mayAccess({
      userId: membership.userId,
      workspaceId: membership.organizationId,
      role: membership.role,
      active: membership.active,
    }, organizationId, permission)) {
      throw new ForbiddenException('WORKSPACE_ACCESS_DENIED');
    }
    return {
      userId: membership.userId,
      organizationId: membership.organizationId,
      role: membership.role,
      permissions: permissionsForRole(membership.role),
    };
  }
}
