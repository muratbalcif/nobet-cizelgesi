import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, Profession } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../../shared/database/prisma.service';
import { assertTenantQuota } from '../../billing/infrastructure/prisma-billing-quota';
import { AUDIT_OUTBOX_WRITER, AuditOutboxRecord, AuditOutboxWriter } from '../../audit/application/audit-outbox.port';
import { EmployeeImportMapping, EmployeeImportSourceRow, validateEmployeeImportRows } from '../domain/employee-import';
import { isLegacyProfession } from '../application/job-category.service';
import { EmployeeAuditContext, EmployeeImportAuditContext, EmployeeImportResult, EmployeeImportSnapshot, EmployeeImportStoredRow, EmployeeInput, EmployeeListQuery, EmployeePatch, WorkforcePersistence } from '../application/workforce-persistence.port';

const employeeSelect = {
  id: true,
  organizationId: true,
  fullName: true,
  profession: true,
  jobCategoryId: true,
  jobCategory: { select: { code: true, displayName: true } },
  fte: true,
  active: true,
  department: { select: { id: true, name: true } },
  skills: { select: { code: true }, orderBy: { code: 'asc' as const } },
  createdAt: true,
  updatedAt: true,
};

function employeeResponse(row: Prisma.EmployeeGetPayload<{ select: typeof employeeSelect }>) {
  return {
    id: row.id,
    fullName: row.fullName,
    profession: row.profession,
    jobCategoryId: row.jobCategoryId,
    jobCategory: row.jobCategory,
    fte: row.fte.toFixed(2),
    active: row.active,
    department: row.department,
    skills: row.skills.map(({ code }) => code),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

@Injectable()
export class PrismaWorkforcePersistence implements WorkforcePersistence {
  constructor(
    private readonly db: PrismaService,
    @Inject(AUDIT_OUTBOX_WRITER) private readonly auditOutbox: AuditOutboxWriter,
  ) {}

  async create(organizationId: string, input: EmployeeInput, audit: EmployeeAuditContext) {
    return this.db.$transaction(async (tx) => {
      await assertTenantQuota(tx, organizationId, 'employee:create');
      const departmentId = input.departmentId ?? await this.defaultDepartmentId(tx, organizationId);
      await this.assertDepartmentTenant(tx, organizationId, departmentId);
      const category = await this.resolveCategory(tx, organizationId, input.profession, input.jobCategoryId);
      const row = await tx.employee.create({
        data: {
          organizationId,
          departmentId,
          fullName: input.fullName,
          profession: category.profession,
          jobCategoryId: category.id,
          fte: new Prisma.Decimal(input.fte),
        },
        select: employeeSelect,
      });
      if (input.skills.length) await tx.employeeSkill.createMany({ data: input.skills.map((code) => ({ organizationId, employeeId: row.id, code })) });
      const complete = await tx.employee.findUniqueOrThrow({ where: { id_organizationId: { id: row.id, organizationId } }, select: employeeSelect });
      await this.appendAudit(tx, audit, organizationId, row.id, 'created', ['fullName', 'profession', 'jobCategoryId', 'skills', 'fte', 'departmentId', 'active']);
      return employeeResponse(complete);
    });
  }

  async list(organizationId: string, query: EmployeeListQuery) {
    const where: Prisma.EmployeeWhereInput = {
      organizationId,
      ...(query.search ? { fullName: { contains: query.search.trim(), mode: 'insensitive' } } : {}),
      ...(query.profession ? { profession: query.profession } : {}),
      ...(query.jobCategoryId ? { jobCategoryId: query.jobCategoryId } : {}),
      ...(query.active === undefined ? {} : { active: query.active }),
      ...(query.skillCode ? { skills: { some: { organizationId, code: query.skillCode } } } : {}),
    };
    const [rows, total] = await Promise.all([
      this.db.employee.findMany({ where, select: employeeSelect, orderBy: [{ fullName: 'asc' }, { id: 'asc' }], skip: query.skip ?? (query.page - 1) * query.pageSize, take: query.pageSize }),
      this.db.employee.count({ where }),
    ]);
    return { items: rows.map(employeeResponse), page: query.page, pageSize: query.pageSize, total, totalPages: Math.ceil(total / query.pageSize) };
  }

  async find(organizationId: string, employeeId: string) {
    const row = await this.db.employee.findFirst({ where: { id: employeeId, organizationId }, select: employeeSelect });
    return row ? employeeResponse(row) : null;
  }

  async update(organizationId: string, employeeId: string, patch: EmployeePatch, audit: EmployeeAuditContext) {
    return this.db.$transaction(async (tx) => {
      await this.assertDepartmentTenant(tx, organizationId, patch.departmentId);
      const { skills, fte, jobCategoryId, profession, ...scalarFields } = patch;
      const category = profession !== undefined || jobCategoryId !== undefined
        ? await this.resolveCategory(tx, organizationId, profession, jobCategoryId)
        : undefined;
      try {
        const row = await tx.employee.update({
          where: { id_organizationId: { id: employeeId, organizationId } },
          data: {
            ...scalarFields,
            ...(category ? { profession: category.profession, jobCategoryId: category.id } : {}),
            ...(fte === undefined ? {} : { fte: new Prisma.Decimal(fte) }),
          },
          select: employeeSelect,
        });
        if (skills !== undefined) {
          await tx.employeeSkill.deleteMany({ where: { organizationId, employeeId } });
          if (skills.length) await tx.employeeSkill.createMany({ data: skills.map((code) => ({ organizationId, employeeId, code })) });
        }
        const complete = skills === undefined
          ? row
          : await tx.employee.findUniqueOrThrow({ where: { id_organizationId: { id: employeeId, organizationId } }, select: employeeSelect });
        await this.appendAudit(tx, audit, organizationId, employeeId, 'updated', Object.keys(patch));
        return employeeResponse(complete);
      } catch (error) {
        this.mapMissing(error);
      }
    });
  }

  async setActive(organizationId: string, employeeId: string, active: boolean, audit: EmployeeAuditContext) {
    return this.db.$transaction(async (tx) => {
      if (active) {
        const current = await tx.employee.findFirst({ where: { id: employeeId, organizationId }, select: { active: true } });
        if (current && !current.active) await assertTenantQuota(tx, organizationId, 'employee:create');
      }
      try {
        const row = await tx.employee.update({
          where: { id_organizationId: { id: employeeId, organizationId } },
          data: { active },
          select: employeeSelect,
        });
        await this.appendAudit(tx, audit, organizationId, employeeId, active ? 'activated' : 'deactivated', ['active']);
        return employeeResponse(row);
      } catch (error) {
        this.mapMissing(error);
      }
    });
  }

  async getImportSnapshot(organizationId: string): Promise<EmployeeImportSnapshot> {
    const [employees, departments] = await Promise.all([
      this.db.employee.findMany({ where: { organizationId }, select: { fullName: true } }),
      this.db.department.findMany({ where: { organizationId }, select: { id: true, name: true } }),
    ]);
    return { employees, departments };
  }

  async commitImport(
    organizationId: string,
    actorId: string,
    idempotencyKey: string,
    contentHash: string,
    rows: readonly EmployeeImportSourceRow[],
    mapping: EmployeeImportMapping,
    audit: EmployeeImportAuditContext,
  ): Promise<EmployeeImportResult> {
    try {
      return await this.db.$transaction(async (tx) => {
        // Serialize imports per workspace so distinct keys cannot pass the duplicate-name snapshot concurrently.
        await tx.$queryRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${organizationId}, 0)) IS NULL AS locked`);
        const existing = await tx.employeeImportReceipt.findUnique({
          where: { organizationId_idempotencyKey: { organizationId, idempotencyKey } },
          select: { contentHash: true, result: true },
        });
        if (existing) return this.replayReceipt(existing, idempotencyKey, contentHash);

        const [employees, departments, organization] = await Promise.all([
          tx.employee.findMany({ where: { organizationId }, select: { fullName: true } }),
          tx.department.findMany({ where: { organizationId }, select: { id: true, name: true } }),
          tx.organization.findUnique({ where: { id: organizationId }, select: { unitName: true } }),
        ]);
        const defaultDepartmentId = departments.find(({ name }) => name === organization?.unitName)?.id;
        const industry = await tx.organization.findUnique({
          where: { id: organizationId }, select: { industryProfile: { select: { code: true } } },
        });
        if ((industry?.industryProfile?.code ?? 'HEALTHCARE') !== 'HEALTHCARE') {
          throw new BadRequestException('GENERIC_CSV_IMPORT_REQUIRES_GP03_MAPPING');
        }
        const legacyCategories = await tx.jobCategory.findMany({
          where: { organizationId, active: true },
          select: { id: true, code: true },
        });
        const categoryByProfession = new Map(legacyCategories.map(c => [c.code, c.id]));

        const validation = validateEmployeeImportRows(rows, mapping, employees, departments);
        const ready = validation.filter((row) => row.status === 'READY');
        if (ready.length) await assertTenantQuota(tx, organizationId, 'employee:create', ready.length);
        const employeeIds = new Map<number, string>(ready.map(({ sourceRow }) => [sourceRow, randomUUID()]));

        if (ready.length) {
          await tx.employee.createMany({ data: ready.map(({ sourceRow, employee }) => ({
            id: employeeIds.get(sourceRow)!,
            organizationId,
            departmentId: employee!.departmentId ?? defaultDepartmentId,
            fullName: employee!.fullName,
            profession: employee!.profession as Profession,
            jobCategoryId: categoryByProfession.get(employee!.profession) ?? null,
            fte: new Prisma.Decimal(employee!.fte),
          })) });
          const skills = ready.flatMap(({ sourceRow, employee }) => employee!.skills.map((code) => ({
            organizationId,
            employeeId: employeeIds.get(sourceRow)!,
            code,
          })));
          if (skills.length) await tx.employeeSkill.createMany({ data: skills });
          const auditRecords: AuditOutboxRecord[] = ready.map(({ sourceRow }) => {
            const employeeId = employeeIds.get(sourceRow)!;
            return {
              eventId: randomUUID(),
              actorId: audit.actorId,
              organizationId,
              action: 'workforce.employee.imported',
              eventType: 'workforce.employee.imported',
              aggregateType: 'Employee',
              aggregateId: employeeId,
              correlationId: audit.correlationId,
              requestId: audit.requestId,
              payload: { employeeId, changedFields: 'fullName,profession,skills,fte,departmentId,active' },
            };
          });
          await this.auditOutbox.appendMany(tx, auditRecords);
        }

        const storedRows: EmployeeImportStoredRow[] = validation.map(({ sourceRow, status, errorCodes }) => ({
          sourceRow,
          status: status === 'READY' ? 'IMPORTED' : status,
          ...(status === 'READY' ? { employeeId: employeeIds.get(sourceRow)! } : {}),
          errorCodes,
        }));
        const summary = {
          total: storedRows.length,
          imported: storedRows.filter(({ status }) => status === 'IMPORTED').length,
          invalid: storedRows.filter(({ status }) => status === 'INVALID').length,
          duplicate: storedRows.filter(({ status }) => status === 'DUPLICATE').length,
        };
        const result = { summary, rows: storedRows };
        await tx.employeeImportReceipt.create({ data: {
          organizationId,
          idempotencyKey,
          contentHash,
          createdBy: actorId,
          result: result as unknown as Prisma.InputJsonValue,
        } });
        return { idempotencyKey, contentHash, replayed: false, ...result };
      }, { maxWait: 5_000, timeout: 30_000 });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const existing = await this.db.employeeImportReceipt.findUnique({
          where: { organizationId_idempotencyKey: { organizationId, idempotencyKey } },
          select: { contentHash: true, result: true },
        });
        if (existing) return this.replayReceipt(existing, idempotencyKey, contentHash);
      }
      throw error;
    }
  }

  private async resolveCategory(
    tx: Prisma.TransactionClient, organizationId: string,
    profession?: Profession, categoryId?: string,
  ): Promise<{ id: string; profession: Profession | null }> {
    const organization = await tx.organization.findUnique({
      where: { id: organizationId }, select: { industryProfile: { select: { code: true } } },
    });
    if (!organization) throw new NotFoundException('WORKSPACE_NOT_FOUND');
    const industry = organization.industryProfile?.code ?? 'HEALTHCARE';
    if (industry === 'HEALTHCARE' && !profession && !categoryId) {
      throw new BadRequestException('EMPLOYEE_PROFESSION_REQUIRED');
    }
    if (industry !== 'HEALTHCARE' && profession) {
      throw new BadRequestException('JOB_CATEGORY_REQUIRED_FOR_SECTOR');
    }
    const category = categoryId
      ? await tx.jobCategory.findFirst({ where: { id: categoryId, organizationId, active: true } })
      : await tx.jobCategory.findUnique({ where: { organizationId_code: { organizationId, code: profession! } } });
    if (!category || !category.active) throw new BadRequestException('JOB_CATEGORY_NOT_IN_WORKSPACE');
    if (industry === 'HEALTHCARE') {
      if (!isLegacyProfession(category.code)) throw new BadRequestException('HEALTHCARE_JOB_CATEGORY_V2_UNSUPPORTED');
      if (profession && profession !== category.code) throw new BadRequestException('JOB_CATEGORY_PROFESSION_CONFLICT');
      return { id: category.id, profession: category.code as Profession };
    }
    return { id: category.id, profession: null };
  }

  private async assertDepartmentTenant(tx: Prisma.TransactionClient, organizationId: string, departmentId?: string): Promise<void> {
    if (!departmentId) return;
    const department = await tx.department.findFirst({ where: { id: departmentId, organizationId }, select: { id: true } });
    if (!department) throw new BadRequestException('DEPARTMENT_NOT_IN_WORKSPACE');
  }

  private async defaultDepartmentId(tx: Prisma.TransactionClient, organizationId: string): Promise<string | undefined> {
    const organization = await tx.organization.findUnique({ where: { id: organizationId }, select: { unitName: true } });
    if (!organization) return undefined;
    const department = await tx.department.findFirst({ where: { organizationId, name: organization.unitName }, select: { id: true } });
    return department?.id;
  }

  private async appendAudit(tx: Prisma.TransactionClient, audit: EmployeeAuditContext, organizationId: string, employeeId: string, action: string, changedFields: string[]): Promise<void> {
    await this.auditOutbox.append(tx, {
      eventId: audit.eventId,
      actorId: audit.actorId,
      organizationId,
      action: `workforce.employee.${action}`,
      eventType: `workforce.employee.${action}`,
      aggregateType: 'Employee',
      aggregateId: employeeId,
      correlationId: audit.correlationId,
      requestId: audit.requestId,
      payload: { employeeId, changedFields: changedFields.sort().join(',') },
    });
  }

  private replayReceipt(
    existing: { contentHash: string; result: Prisma.JsonValue },
    idempotencyKey: string,
    contentHash: string,
  ): EmployeeImportResult {
    if (existing.contentHash !== contentHash) throw new ConflictException('IDEMPOTENCY_KEY_REUSED');
    const stored = existing.result as unknown as Pick<EmployeeImportResult, 'summary' | 'rows'>;
    return { idempotencyKey, contentHash, replayed: true, summary: stored.summary, rows: stored.rows };
  }

  private mapMissing(error: unknown): never {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') throw new NotFoundException('EMPLOYEE_NOT_FOUND');
    throw error;
  }
}
