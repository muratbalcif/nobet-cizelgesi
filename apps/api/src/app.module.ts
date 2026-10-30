import { Controller, Get, MiddlewareConsumer, Module, NestModule, RequestMethod, ServiceUnavailableException } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { DatabaseModule } from './shared/database/database.module';
import { BillingModule } from './modules/billing/billing.module';
import { IdentityService } from './modules/identity/application/identity.service';
import { IDENTITY_EMAIL_SENDER } from './modules/identity/application/identity-email-sender.port';
import { IDENTITY_PERSISTENCE } from './modules/identity/application/identity-persistence.port';
import { IDENTITY_SESSION_VERIFIER } from './modules/identity/application/identity-session.port';
import { IdentityController } from './modules/identity/presentation/identity.controller';
import { SmtpIdentityEmailSender } from './modules/identity/infrastructure/smtp-identity-email-sender';
import { PrismaIdentityPersistence } from './modules/identity/infrastructure/prisma-identity-persistence';
import { FirebaseAdminIdentityTokenVerifier } from './modules/identity/infrastructure/firebase-admin-identity-token-verifier';
import { FIREBASE_IDENTITY_TOKEN_VERIFIER } from './modules/identity/application/identity-persistence.port';
import { WorkspacesService } from './modules/tenancy/application/workspaces.service';
import { WorkspaceAccessService } from './modules/tenancy/application/workspace-access.service';
import { WORKSPACE_PERSISTENCE } from './modules/tenancy/application/workspace-persistence.port';
import { WorkspacesController } from './modules/tenancy/presentation/workspaces.controller';
import { AccessGuard } from './modules/tenancy/presentation/access.guard';
import { PrismaWorkspacePersistence } from './modules/tenancy/infrastructure/prisma-workspace-persistence';
import { Public } from './shared/security/public.decorator';
import { OUTBOX_PERSISTENCE, OUTBOX_PROCESSOR, OUTBOX_PUBLISHER } from './modules/audit/application/outbox-publisher.port';
import { OutboxProcessor } from './modules/audit/application/outbox-processor';
import { PrismaOutboxPersistence } from './modules/audit/infrastructure/prisma-outbox-persistence';
import { GenerationOutboxPublisher } from './modules/optimization/infrastructure/generation-outbox-publisher';
import { OutboxWorker } from './modules/audit/infrastructure/outbox.worker';
import { CorrelationIdMiddleware } from './shared/http/correlation-id.middleware';
import { AuditOutboxModule } from './modules/audit/audit-outbox.module';
import { WorkforceModule } from './modules/workforce/workforce.module';
import { AvailabilityModule } from './modules/availability/availability.module';
import { SchedulingModule } from './modules/scheduling/scheduling.module';
import { TemporaryStaffingModule } from './modules/temporary-staffing/temporary-staffing.module';
import { PoliciesModule } from './modules/policies/policies.module';
import { OptimizationModule } from './modules/optimization/optimization.module';
import { PrismaService } from './shared/database/prisma.service';
import { BullMqGenerationQueue } from './modules/optimization/infrastructure/bullmq-generation-queue';
import { GenerationWorker } from './modules/optimization/infrastructure/generation.worker';
import { observabilityMetrics } from './shared/observability/observability-metrics';
import { timingSafeEqual } from 'node:crypto';
import { Header, Req, UnauthorizedException } from '@nestjs/common';
import { writeStructuredLog } from './shared/observability/structured-log';

@Controller('health')
@Public()
export class HealthController {
  constructor(private readonly db: PrismaService, private readonly queue: BullMqGenerationQueue, private readonly worker: GenerationWorker) {}

  @Get()
  check() {
    return { status: 'ok', service: 'nobet-api', pilot: 'healthcare' };
  }

  @Get('metrics')
  @Header('Content-Type', 'text/plain; version=0.0.4; charset=utf-8')
  async metrics(@Req() request: { headers: Record<string, string | string[] | undefined> }): Promise<string> {
    if (process.env.NODE_ENV === 'production') {
      const expected = process.env.METRICS_BEARER_TOKEN ?? '';
      const authorization = request.headers.authorization;
      const supplied = typeof authorization === 'string' && authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
      const expectedBytes = Buffer.from(expected);
      const suppliedBytes = Buffer.from(supplied);
      if (!expected || expectedBytes.length !== suppliedBytes.length || !timingSafeEqual(expectedBytes, suppliedBytes)) throw new UnauthorizedException();
    }
    try { await this.queue.refreshMetrics(); } catch {
      writeStructuredLog('warn', 'metrics.queue.refresh_failed', { dependency: 'redis', errorCode: 'REDIS_METRICS_REFRESH_FAILED' });
    }
    return observabilityMetrics.render();
  }

  @Get('ready')
  async ready() {
    try { await this.db.$queryRaw`SELECT 1`; } catch {
      writeStructuredLog('error', 'health.dependency.failed', { dependency: 'postgres', errorCode: 'POSTGRES_NOT_READY' });
      throw new ServiceUnavailableException({ status: 'not_ready', code: 'DEPENDENCY_NOT_READY' });
    }
    try { await this.queue.checkConnection(); } catch {
      writeStructuredLog('error', 'health.dependency.failed', { dependency: 'redis', errorCode: 'REDIS_NOT_READY' });
      throw new ServiceUnavailableException({ status: 'not_ready', code: 'DEPENDENCY_NOT_READY' });
    }
    if (!this.worker.isReady()) {
      writeStructuredLog('error', 'health.dependency.failed', { dependency: 'worker', errorCode: 'WORKER_NOT_READY' });
      throw new ServiceUnavailableException({ status: 'not_ready', code: 'DEPENDENCY_NOT_READY' });
    }
    return { status: 'ready', service: 'nobet-api' };
  }
}

@Module({
  imports: [DatabaseModule, BillingModule, AuditOutboxModule, WorkforceModule, AvailabilityModule, SchedulingModule, TemporaryStaffingModule, PoliciesModule, OptimizationModule],
  controllers: [HealthController, IdentityController, WorkspacesController],
  providers: [
    IdentityService,
    { provide: IDENTITY_SESSION_VERIFIER, useExisting: IdentityService },
    WorkspacesService,
    WorkspaceAccessService,
    { provide: WORKSPACE_PERSISTENCE, useClass: PrismaWorkspacePersistence },
    { provide: APP_GUARD, useClass: AccessGuard },
    OutboxProcessor,
    OutboxWorker,
    { provide: OUTBOX_PROCESSOR, useExisting: OutboxProcessor },
    { provide: OUTBOX_PERSISTENCE, useClass: PrismaOutboxPersistence },
    { provide: OUTBOX_PUBLISHER, useExisting: GenerationOutboxPublisher },
    { provide: IDENTITY_EMAIL_SENDER, useClass: SmtpIdentityEmailSender },
    { provide: IDENTITY_PERSISTENCE, useClass: PrismaIdentityPersistence },
    { provide: FIREBASE_IDENTITY_TOKEN_VERIFIER, useClass: FirebaseAdminIdentityTokenVerifier },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(CorrelationIdMiddleware).forRoutes({ path: '*', method: RequestMethod.ALL });
  }
}
