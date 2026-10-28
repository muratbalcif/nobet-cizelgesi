import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, Profession } from '@prisma/client';
import { PrismaService } from '../../../shared/database/prisma.service';
import { AUDIT_OUTBOX_WRITER, AuditOutboxWriter } from '../../audit/application/audit-outbox.port';
import { EmployeeAuditContext, EmployeeInput, EmployeeListQuery, EmployeePatch, WorkforcePersistence } from '../application/workforce-persistence.port';

const employeeSelect = {
  id: true,
  organizationId: true,
  fullName: true,
  profession: true,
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
      await this.assertDepartmentTenant(tx, organizationId, input.departmentId);
      const row = await tx.employee.create({
        data: {
          organizationId,
          departmentId: input.departmentId,
          fullName: input.fullName,
          profession: input.profession,
          fte: new Prisma.Decimal(input.fte),
        },
        select: employeeSelect,
      });
      if (input.skills.length) await tx.employeeSkill.createMany({ data: input.skills.map((code) => ({ organizationId, employeeId: row.id, code })) });
      const complete = await tx.employee.findUniqueOrThrow({ where: { id_organizationId: { id: row.id, organizationId } }, select: employeeSelect });
      await this.appendAudit(tx, audit, organizationId, row.id, 'created', ['fullName', 'profession', 'skills', 'fte', 'departmentId', 'active']);
      return employeeResponse(complete);
    });
  }

  async list(organizationId: string, query: EmployeeListQuery) {
    const where: Prisma.EmployeeWhereInput = {
      organizationId,
      ...(query.search ? { fullName: { contains: query.search.trim(), mode: 'insensitive' } } : {}),
      ...(query.profession ? { profession: query.profession } : {}),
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
      const { skills, fte, ...scalarFields } = patch;
      try {
        const row = await tx.employee.update({
          where: { id_organizationId: { id: employeeId, organizationId } },
          data: {
            ...scalarFields,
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

  private async assertDepartmentTenant(tx: Prisma.TransactionClient, organizationId: string, departmentId?: string): Promise<void> {
    if (!departmentId) return;
    const department = await tx.department.findFirst({ where: { id: departmentId, organizationId }, select: { id: true } });
    if (!department) throw new BadRequestException('DEPARTMENT_NOT_IN_WORKSPACE');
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

  private mapMissing(error: unknown): never {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') throw new NotFoundException('EMPLOYEE_NOT_FOUND');
    throw error;
  }
}
