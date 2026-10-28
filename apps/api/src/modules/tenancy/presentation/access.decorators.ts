import { SetMetadata, createParamDecorator, ExecutionContext } from '@nestjs/common';
import { WorkspacePermission as Permission } from '../domain/access-policy';
import { ActorContext } from '../application/actor-context';

export const AUTHORIZATION_POLICY = 'authorization_policy';

export type AuthorizationPolicy =
  | { readonly kind: 'authenticated' }
  | { readonly kind: 'workspace'; readonly permission: Permission };

export const Authenticated = () => SetMetadata(AUTHORIZATION_POLICY, { kind: 'authenticated' } satisfies AuthorizationPolicy);
export const WorkspacePermission = (permission: Permission) =>
  SetMetadata(AUTHORIZATION_POLICY, { kind: 'workspace', permission } satisfies AuthorizationPolicy);

export const CurrentActor = createParamDecorator((_data: unknown, context: ExecutionContext): ActorContext => {
  return context.switchToHttp().getRequest<{ actor: ActorContext }>().actor;
});
