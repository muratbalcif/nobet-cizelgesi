import { CanActivate, ExecutionContext, Injectable, TooManyRequestsException } from '@nestjs/common';

// Single-instance development safeguard. Production requires a shared Redis-backed
// limiter at ingress and application level to prevent distributed brute force.
@Injectable()
export class AuthRateLimitGuard implements CanActivate {
  private readonly attempts = new Map<string, { count: number; resetAt: number }>();
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<{ ip?: string; socket?: { remoteAddress?: string }; path?: string }>();
    const key = (request.ip ?? request.socket?.remoteAddress ?? 'unknown') + ':' + context.getHandler().name;
    const now = Date.now();
    if (this.attempts.size > 50000) this.attempts.clear();
    const current = this.attempts.get(key);
    if (!current || current.resetAt <= now) {
      this.attempts.set(key, { count: 1, resetAt: now + 15 * 60 * 1000 });
      return true;
    }
    if (current.count >= 10) throw new TooManyRequestsException('AUTH_RATE_LIMIT');
    current.count++;
    return true;
  }
}
