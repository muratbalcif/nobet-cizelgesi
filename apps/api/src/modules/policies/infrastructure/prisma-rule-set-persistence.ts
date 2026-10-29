import { ConflictException, Injectable } from '@nestjs/common';
import { Prisma, RuleSetVersion as PrismaRuleSetVersion } from '@prisma/client';
import { PrismaService } from '../../../shared/database/prisma.service';
import { AUDIT_OUTBOX_WRITER, AuditOutboxWriter } from '../../audit/application/audit-outbox.port';
import { Inject } from '@nestjs/common';
import { RuleSetAuditContext, RuleSetPersistence, RuleSetVersionRecord } from '../application/rule-set-persistence.port';
import { RuleSetSchemaVersion, RuleSetSnapshot } from '../domain/rule-set-policy';

const versionSelect = {
  id: true,
  ruleSetId: true,
  organizationId: true,
  version: true,
  schemaVersion: true,
  checksum: true,
  snapshot: true,
  createdBy: true,
  createdAt: true,
} as const;

@Injectable()
export class PrismaRuleSetPersistence implements RuleSetPersistence {
  constructor(
    private readonly db: PrismaService,
    @Inject(AUDIT_OUTBOX_WRITER) private readonly auditOutbox: AuditOutboxWriter,
  ) {}

  async current(organizationId: string): Promise<{ current: RuleSetVersionRecord | null }> {
    const ruleSet = await this.db.ruleSet.findUnique({ where: { organizationId }, select: { id: true, currentVersion: true } });
    if (!ruleSet || ruleSet.currentVersion === 0) return { current: null };
    const version = await this.db.ruleSetVersion.findFirst({
      where: { organizationId, ruleSetId: ruleSet.id, version: ruleSet.currentVersion },
      select: versionSelect,
    });
    return { current: version ? this.toRecord(version) : null };
  }

  async history(organizationId: string): Promise<{ items: RuleSetVersionRecord[] }> {
    const items = await this.db.ruleSetVersion.findMany({ where: { organizationId }, select: versionSelect, orderBy: { version: 'desc' } });
    return { items: items.map((version) => this.toRecord(version)) };
  }

  async createVersion(
    organizationId: string,
    schemaVersion: RuleSetSchemaVersion,
    snapshot: RuleSetSnapshot,
    checksum: string,
    actorId: string,
    audit: RuleSetAuditContext,
  ): Promise<RuleSetVersionRecord> {
    try {
      return await this.db.$transaction(async (tx) => {
        await tx.$queryRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${organizationId}, 0)) IS NULL AS locked`);
        let ruleSet = await tx.ruleSet.findUnique({ where: { organizationId }, select: { id: true, currentVersion: true } });
        if (!ruleSet) {
          ruleSet = await tx.ruleSet.create({ data: { organizationId, currentVersion: 0 }, select: { id: true, currentVersion: true } });
        }
        const version = ruleSet.currentVersion + 1;
        const saved = await tx.ruleSetVersion.create({
          data: {
            organizationId,
            ruleSetId: ruleSet.id,
            version,
            schemaVersion,
            checksum,
            snapshot: snapshot as unknown as Prisma.InputJsonValue,
            createdBy: actorId,
          },
          select: versionSelect,
        });
        await tx.ruleSet.update({ where: { id_organizationId: { id: ruleSet.id, organizationId } }, data: { currentVersion: version } });
        await this.auditOutbox.append(tx, {
          eventId: audit.eventId,
          actorId: audit.actorId,
          organizationId,
          action: 'policies.rule-set-version.created',
          eventType: 'policies.rule-set-version.created',
          aggregateType: 'RuleSetVersion',
          aggregateId: saved.id,
          correlationId: audit.correlationId,
          requestId: audit.requestId,
          payload: { changedFields: 'schemaVersion,version,snapshot,checksum', schemaVersion: String(schemaVersion), version: String(version), checksum },
        });
        return this.toRecord(saved);
      }, { maxWait: 5_000, timeout: 15_000 });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new ConflictException('RULE_SET_VERSION_CONFLICT');
      throw error;
    }
  }

  private toRecord(row: PrismaRuleSetVersion): RuleSetVersionRecord {
    return { ...row, snapshot: row.snapshot as unknown as RuleSetSnapshot };
  }
}
