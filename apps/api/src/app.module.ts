import { Controller, Get, MiddlewareConsumer, Module, NestModule, RequestMethod } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { PrismaService } from './shared/database/prisma.service';
import { IdentityService } from './modules/identity/application/identity.service';
import { IDENTITY_EMAIL_SENDER } from './modules/identity/application/identity-email-sender.port';
import { IDENTITY_PERSISTENCE } from './modules/identity/application/identity-persistence.port';
import { IDENTITY_SESSION_VERIFIER } from './modules/identity/application/identity-session.port';
import { IdentityController } from './modules/identity/presentation/identity.controller';
import { SmtpIdentityEmailSender } from './modules/identity/infrastructure/smtp-identity-email-sender';
import { PrismaIdentityPersistence } from './modules/identity/infrastructure/prisma-identity-persistence';
import { WorkspacesService } from './modules/tenancy/application/workspaces.service';
import { WorkspaceAccessService } from './modules/tenancy/application/workspace-access.service';
import { WORKSPACE_PERSISTENCE } from './modules/tenancy/application/workspace-persistence.port';
import { WorkspacesController } from './modules/tenancy/presentation/workspaces.controller';
import { AccessGuard } from './modules/tenancy/presentation/access.guard';
import { PrismaWorkspacePersistence } from './modules/tenancy/infrastructure/prisma-workspace-persistence';
import { Public } from './shared/security/public.decorator';
import { AUDIT_OUTBOX_WRITER } from './modules/audit/application/audit-outbox.port';
import { OUTBOX_PERSISTENCE, OUTBOX_PROCESSOR, OUTBOX_PUBLISHER } from './modules/audit/application/outbox-publisher.port';
import { OutboxProcessor } from './modules/audit/application/outbox-processor';
import { PrismaAuditOutboxWriter } from './modules/audit/infrastructure/prisma-audit-outbox-writer';
import { PrismaOutboxPersistence } from './modules/audit/infrastructure/prisma-outbox-persistence';
import { HttpOutboxPublisher } from './modules/audit/infrastructure/http-outbox-publisher';
import { OutboxWorker } from './modules/audit/infrastructure/outbox.worker';
import { CorrelationIdMiddleware } from './shared/http/correlation-id.middleware';

@Controller('health')
@Public()
class HealthController {
  @Get()
  check() {
    return { status: 'ok', service: 'nobet-api', pilot: 'healthcare' };
  }
}

@Module({
  controllers: [HealthController, IdentityController, WorkspacesController],
  providers: [
    PrismaService,
    IdentityService,
    { provide: IDENTITY_SESSION_VERIFIER, useExisting: IdentityService },
    WorkspacesService,
    WorkspaceAccessService,
    { provide: WORKSPACE_PERSISTENCE, useClass: PrismaWorkspacePersistence },
    { provide: APP_GUARD, useClass: AccessGuard },
    OutboxProcessor,
    OutboxWorker,
    { provide: OUTBOX_PROCESSOR, useExisting: OutboxProcessor },
    { provide: AUDIT_OUTBOX_WRITER, useClass: PrismaAuditOutboxWriter },
    { provide: OUTBOX_PERSISTENCE, useClass: PrismaOutboxPersistence },
    { provide: OUTBOX_PUBLISHER, useClass: HttpOutboxPublisher },
    { provide: IDENTITY_EMAIL_SENDER, useClass: SmtpIdentityEmailSender },
    { provide: IDENTITY_PERSISTENCE, useClass: PrismaIdentityPersistence },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(CorrelationIdMiddleware).forRoutes({ path: '*', method: RequestMethod.ALL });
  }
}
