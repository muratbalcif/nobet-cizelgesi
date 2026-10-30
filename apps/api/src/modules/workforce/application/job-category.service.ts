import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../../shared/database/prisma.service';
import { AUDIT_OUTBOX_WRITER, AuditOutboxWriter } from '../../audit/application/audit-outbox.port';
import { Inject } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { RequestContext } from '../../../shared/http/request-context';

export const HEALTHCARE_ROLES = {
  DOCTOR: 'Doktor', NURSE: 'Hemşire', MIDWIFE: 'Ebe',
  TECHNICIAN: 'Teknisyen', OTHER: 'Diğer sağlık personeli',
} as const;
export type LegacyProfession = keyof typeof HEALTHCARE_ROLES;
export function isLegacyProfession(value: string): value is LegacyProfession {
  return Object.hasOwn(HEALTHCARE_ROLES, value);
}
export function normalizeJobCategoryCode(value: string): string {
  const code = typeof value === 'string' ? value.trim().toUpperCase() : '';
  if (!/^[A-Z][A-Z0-9_]{1,63}$/.test(code)) throw new BadRequestException('JOB_CATEGORY_CODE_INVALID');
  return code;
}

@Injectable()
export class JobCategoryService {
  constructor(
    private readonly db: PrismaService,
    @Inject(AUDIT_OUTBOX_WRITER) private readonly audit: AuditOutboxWriter,
  ) {}

  list(organizationId: string) {
    return this.db.jobCategory.findMany({
      where: { organizationId }, orderBy: [{ active: 'desc' }, { code: 'asc' }],
      select: { id: true, code: true, displayName: true, active: true },
    });
  }

  async create(organizationId: string, actorId: string, codeValue: string, labelValue: string, request: RequestContext) {
    const code = normalizeJobCategoryCode(codeValue);
    const displayName = typeof labelValue === 'string' ? labelValue.trim() : '';
    if (displayName.length < 2 || displayName.length > 120) throw new BadRequestException('JOB_CATEGORY_NAME_INVALID');
    return this.db.$transaction(async tx => {
      await tx.$queryRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${organizationId}, 0)) IS NULL AS locked`);
      const organization = await tx.organization.findUnique({
        where: { id: organizationId }, select: { industryProfile: { select: { code: true } } },
      });
      if (!organization) throw new NotFoundException('WORKSPACE_NOT_FOUND');
      // Legacy health fields must remain representable for the V2 solver.
      const industry = organization.industryProfile?.code ?? 'HEALTHCARE';
      if (industry === 'HEALTHCARE' && !isLegacyProfession(code)) {
        throw new BadRequestException('HEALTHCARE_JOB_CATEGORY_V2_UNSUPPORTED');
      }
      const existing = await tx.jobCategory.findUnique({ where: { organizationId_code: { organizationId, code } } });
      if (existing) throw new ConflictException('JOB_CATEGORY_EXISTS');
      const category = await tx.jobCategory.create({
        data: { organizationId, code, displayName },
        select: { id: true, code: true, displayName: true, active: true },
      });
      await this.audit.append(tx, {
        eventId: randomUUID(), actorId, organizationId,
        action: 'workforce.job-category.created', eventType: 'workforce.job-category.created',
        aggregateType: 'JobCategory', aggregateId: category.id,
        correlationId: request.correlationId, requestId: request.requestId,
        payload: { categoryId: category.id, code: category.code },
      });
      return category;
    });
  }
}
