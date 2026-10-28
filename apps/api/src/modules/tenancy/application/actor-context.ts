import { WorkspacePermission, WorkspaceRole } from '../domain/access-policy';

/** Built by the API guard from a live session and database membership. */
export interface ActorContext {
  readonly userId: string;
  readonly organizationId?: string;
  readonly role?: WorkspaceRole;
  readonly permissions: readonly WorkspacePermission[];
}
