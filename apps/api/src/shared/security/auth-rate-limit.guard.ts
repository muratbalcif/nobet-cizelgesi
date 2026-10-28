import { CanActivate, ExecutionContext, HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { PrismaService } from '../database/prisma.service';

/** PostgreSQL atomic UPSERT gives rate limits shared by all API processes.
 * Never trust X-Forwarded-For without explicitly configured reverse proxy trust.
 */
@Injectable()
export class AuthRateLimitGuard implements CanActivate {
  constructor(private readonly db: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<{
      ip?: string;
      socket?: { remoteAddress?: string };
      body?: { email?: unknown };
    }>();
    const route = context.getHandler().name;
    const remoteIp = request.ip ?? request.socket?.remoteAddress ?? 'unknown';
    const ipKey = this.key('ip:' + remoteIp + ':' + route);
    const ipHits = await this.increment(ipKey);
    if (ipHits > 30) throw new HttpException('AUTH_RATE_LIMIT', HttpStatus.TOO_MANY_REQUESTS);

    // Also limit attempts against the same account from distributed source IPs.
    if (typeof request.body?.email === 'string') {
      const email = request.body.email.trim().toLowerCase().slice(0, 254);
      const accountHits = await this.increment(this.key('account:' + email + ':' + route));
      if (accountHits > 10) throw new HttpException('AUTH_RATE_LIMIT', HttpStatus.TOO_MANY_REQUESTS);
    }
    return true;
  }

  private key(value: string): string {
    return createHash('sha256').update(value).digest('hex');
  }

  private async increment(key: string): Promise<number> {
    const rows = await this.db.$queryRaw<{ hits: number }[]>`
      INSERT INTO "AuthThrottle" ("key", "hits", "windowEndsAt")
      VALUES (${key}, 1, NOW() + INTERVAL '15 minutes')
      ON CONFLICT ("key") DO UPDATE SET
        "hits" = CASE
          WHEN "AuthThrottle"."windowEndsAt" <= NOW() THEN 1
          ELSE "AuthThrottle"."hits" + 1
        END,
        "windowEndsAt" = CASE
          WHEN "AuthThrottle"."windowEndsAt" <= NOW() THEN NOW() + INTERVAL '15 minutes'
          ELSE "AuthThrottle"."windowEndsAt"
        END
      RETURNING "hits"
    `;
    return rows[0]?.hits ?? Number.POSITIVE_INFINITY;
  }
}
