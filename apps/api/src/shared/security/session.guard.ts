import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { IdentityService } from '../../modules/identity/application/identity.service';

export interface SessionRequest {
  headers: { authorization?: string };
  params: Record<string, string>;
  actor?: { userId: string };
}

@Injectable()
export class SessionGuard implements CanActivate {
  constructor(private readonly identity: IdentityService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<SessionRequest>();
    const userId = await this.identity.requireUser(request.headers.authorization);
    request.actor = { userId };
    return true;
  }
}
