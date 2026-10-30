import { CanActivate, ExecutionContext, ForbiddenException, Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { IDENTITY_SESSION_VERIFIER, IdentitySessionVerifier } from '../../identity/application/identity-session.port';
import { ActorContext } from '../application/actor-context';
import { WorkspaceAccessService } from '../application/workspace-access.service';
import { BillingEntitlementsService } from '../../billing/application/billing-entitlements.service';
import { AUTHORIZATION_POLICY, AuthorizationPolicy } from './access.decorators';
import { PUBLIC_ROUTE } from '../../../shared/security/public.decorator';

interface GuardRequest {
  headers: { authorization?: string };
  params: Record<string, string | undefined>;
  method: string;
  originalUrl?: string;
  url?: string;
  actor?: ActorContext;
}

@Injectable()
export class AccessGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @Inject(IDENTITY_SESSION_VERIFIER) private readonly identity: IdentitySessionVerifier,
    private readonly workspaceAccess: WorkspaceAccessService,
    private readonly billing: BillingEntitlementsService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (this.reflector.getAllAndOverride<boolean>(PUBLIC_ROUTE, [context.getHandler(), context.getClass()])) return true;
    const policy = this.reflector.getAllAndOverride<AuthorizationPolicy>(AUTHORIZATION_POLICY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!policy) throw new ForbiddenException('AUTHORIZATION_POLICY_MISSING');
    const request = context.switchToHttp().getRequest<GuardRequest>();
    const userId = await this.identity.requireUser(request.headers.authorization);
    if (policy.kind === 'authenticated') {
      request.actor = { userId, permissions: [] };
      return true;
    }

    const organizationId = request.params.workspaceId;
    if (!organizationId) throw new ForbiddenException('WORKSPACE_ACCESS_DENIED');
    request.actor = await this.workspaceAccess.authorize(userId, organizationId, policy.permission);
    // Authorize workspace membership first; only then disclose billing restrictions.
    const method = request.method?.toUpperCase();
    const path = (request.originalUrl ?? request.url ?? '').split('?')[0];
    // Keep previous schedules and audit readable even when a subscription expires.
    if (method === 'POST' || method === 'PATCH' || method === 'PUT' || method === 'DELETE') {
      await this.billing.assertWritable(organizationId);
    }
    // Quotas are checked inside employee/import/generation write transactions,
    // not here; doing so would reject safe idempotency replays at a full quota.
    if (method === 'GET' && /\/revisions\/[^/]+\/(?:published\/)?(?:pdf|xlsx)\/?$/u.test(path) && policy.permission === 'schedule:export') {
      await this.billing.assertFeature(organizationId, 'schedule:export');
    }
    return true;
  }
}
