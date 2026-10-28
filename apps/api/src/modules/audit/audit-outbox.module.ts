import { Global, Module } from '@nestjs/common';
import { AUDIT_OUTBOX_WRITER } from './application/audit-outbox.port';
import { PrismaAuditOutboxWriter } from './infrastructure/prisma-audit-outbox-writer';

@Global()
@Module({ providers: [{ provide: AUDIT_OUTBOX_WRITER, useClass: PrismaAuditOutboxWriter }], exports: [AUDIT_OUTBOX_WRITER] })
export class AuditOutboxModule {}
