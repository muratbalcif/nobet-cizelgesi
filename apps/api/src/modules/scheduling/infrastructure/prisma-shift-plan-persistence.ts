import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, ShiftNeedDayType } from '@prisma/client';
import { PrismaService } from '../../../shared/database/prisma.service';
import { AUDIT_OUTBOX_WRITER, AuditOutboxWriter } from '../../audit/application/audit-outbox.port';
import { dailyNeedRules, DailyNeedRule } from '../domain/shift-plan-policy';
import {
  SchedulingAuditContext,
  ShiftNeedRuleInput,
  ShiftNeedRulePatch,
  ShiftPlanPersistence,
  ShiftTypeInput,
  ShiftTypePatch,
  WorkspaceHolidayInput,
} from '../application/shift-plan-persistence.port';

const shiftTypeSelect = {
  id: true,
  code: true,
  name: true,
  startMinute: true,
  durationMinutes: true,
  period: true,
  active: true,
};

@Injectable()
export class PrismaShiftPlanPersistence implements ShiftPlanPersistence {
  constructor(
    private readonly db: PrismaService,
    @Inject(AUDIT_OUTBOX_WRITER) private readonly auditOutbox: AuditOutboxWriter,
  ) {}

  listShiftTypes(organizationId: string) {
    return this.db.shiftType.findMany({ where: { organizationId }, select: shiftTypeSelect, orderBy: [{ active: 'desc' }, { startMinute: 'asc' }, { code: 'asc' }] });
  }

  async createShiftType(organizationId: string, input: ShiftTypeInput, audit: SchedulingAuditContext) {
    try {
      return await this.db.$transaction(async (tx) => {
        await this.lockWorkspace(tx, organizationId);
        const row = await tx.shiftType.create({ data: { organizationId, ...input }, select: shiftTypeSelect });
        await this.appendAudit(tx, audit, organizationId, row.id, 'shift-type.created', 'ShiftType', 'code,name,startMinute,durationMinutes,period');
        return row;
      });
    } catch (error) { this.mapConflict(error, 'SHIFT_TYPE_CODE_CONFLICT'); }
  }

  async updateShiftType(organizationId: string, id: string, input: ShiftTypePatch, audit: SchedulingAuditContext) {
    try {
      return await this.db.$transaction(async (tx) => {
        await this.lockWorkspace(tx, organizationId);
        await this.assertShiftType(tx, organizationId, id);
        const row = await tx.shiftType.update({ where: { id_organizationId: { id, organizationId } }, data: input, select: shiftTypeSelect });
        await this.appendAudit(tx, audit, organizationId, id, 'shift-type.updated', 'ShiftType', Object.keys(input).sort().join(','));
        return row;
      });
    } catch (error) { this.mapMutationError(error, 'SHIFT_TYPE_NOT_FOUND', 'SHIFT_TYPE_CODE_CONFLICT'); }
  }

  async setShiftTypeActive(organizationId: string, id: string, active: boolean, audit: SchedulingAuditContext) {
    try {
      return await this.db.$transaction(async (tx) => {
        await this.lockWorkspace(tx, organizationId);
        await this.assertShiftType(tx, organizationId, id);
        const row = await tx.shiftType.update({ where: { id_organizationId: { id, organizationId } }, data: { active }, select: shiftTypeSelect });
        await this.appendAudit(tx, audit, organizationId, id, `shift-type.${active ? 'activated' : 'deactivated'}`, 'ShiftType', 'active');
        return row;
      });
    } catch (error) { this.mapMutationError(error, 'SHIFT_TYPE_NOT_FOUND', 'SHIFT_TYPE_CODE_CONFLICT'); }
  }

  listNeedRules(organizationId: string) {
    return this.db.shiftNeedRule.findMany({
      where: { organizationId },
      include: { shiftType: { select: shiftTypeSelect } },
      orderBy: [{ active: 'desc' }, { dayType: 'asc' }, { weekday: 'asc' }, { profession: 'asc' }, { requiredSkillCode: 'asc' }],
    });
  }

  async createNeedRule(organizationId: string, input: ShiftNeedRuleInput, audit: SchedulingAuditContext) {
    return this.db.$transaction(async (tx) => {
      await this.lockWorkspace(tx, organizationId);
      await this.assertShiftType(tx, organizationId, input.shiftTypeId, true);
      const category = await this.resolveRuleCategory(tx, organizationId, input.profession, input.jobCategoryId);
      const normalized = { ...input, profession: category.profession ?? undefined, jobCategoryId: category.id };
      const identity = this.ruleIdentity(organizationId, normalized);
      const duplicate = await tx.shiftNeedRule.findFirst({ where: identity, select: { id: true } });
      if (duplicate) throw new ConflictException('SHIFT_NEED_RULE_EXISTS');
      const row = await tx.shiftNeedRule.create({
        data: { organizationId, ...normalized, profession: category.profession, weekday: input.weekday ?? null, requiredSkillCode: input.requiredSkillCode ?? null },
        include: { shiftType: { select: shiftTypeSelect } },
      });
      await this.appendAudit(tx, audit, organizationId, row.id, 'shift-need.created', 'ShiftNeedRule', 'shiftTypeId,dayType,weekday,requiredCount,profession,requiredSkillCode');
      return row;
    }, { maxWait: 5_000, timeout: 15_000 });
  }

  async updateNeedRule(organizationId: string, id: string, input: ShiftNeedRulePatch, audit: SchedulingAuditContext) {
    return this.db.$transaction(async (tx) => {
      await this.lockWorkspace(tx, organizationId);
      const current = await tx.shiftNeedRule.findFirst({ where: { id, organizationId } });
      if (!current) throw new NotFoundException('SHIFT_NEED_RULE_NOT_FOUND');
      await this.assertShiftType(tx, organizationId, input.shiftTypeId ?? current.shiftTypeId, true);
      const complete = { ...current, ...input } as ShiftNeedRuleInput;
      const category = await this.resolveRuleCategory(tx, organizationId, complete.profession, complete.jobCategoryId);
      const normalized = { ...input, profession: category.profession ?? undefined, jobCategoryId: category.id };
      const duplicate = await tx.shiftNeedRule.findFirst({ where: { ...this.ruleIdentity(organizationId, { ...complete, ...normalized }), id: { not: id } }, select: { id: true } });
      if (duplicate) throw new ConflictException('SHIFT_NEED_RULE_EXISTS');
      const row = await tx.shiftNeedRule.update({
        where: { id, organizationId },
        data: { ...normalized, profession: category.profession, weekday: complete.weekday ?? null, requiredSkillCode: complete.requiredSkillCode ?? null },
        include: { shiftType: { select: shiftTypeSelect } },
      });
      await this.appendAudit(tx, audit, organizationId, id, 'shift-need.updated', 'ShiftNeedRule', Object.keys(input).sort().join(','));
      return row;
    }, { maxWait: 5_000, timeout: 15_000 });
  }

  async setNeedRuleActive(organizationId: string, id: string, active: boolean, audit: SchedulingAuditContext) {
    try {
      return await this.db.$transaction(async (tx) => {
        await this.lockWorkspace(tx, organizationId);
        const row = await tx.shiftNeedRule.update({ where: { id, organizationId }, data: { active }, include: { shiftType: { select: shiftTypeSelect } } });
        await this.appendAudit(tx, audit, organizationId, id, `shift-need.${active ? 'activated' : 'deactivated'}`, 'ShiftNeedRule', 'active');
        return row;
      });
    } catch (error) { this.mapMutationError(error, 'SHIFT_NEED_RULE_NOT_FOUND', 'SHIFT_NEED_RULE_EXISTS'); }
  }

  async listHolidays(organizationId: string) {
    const rows = await this.db.workspaceHoliday.findMany({ where: { organizationId }, orderBy: [{ active: 'desc' }, { date: 'asc' }], select: { id: true, date: true, name: true, active: true, createdAt: true, updatedAt: true } });
    return rows.map((row) => ({ ...row, date: isoDate(row.date) }));
  }

  async createHoliday(organizationId: string, input: WorkspaceHolidayInput, audit: SchedulingAuditContext) {
    try {
      return await this.db.$transaction(async (tx) => {
        await this.lockWorkspace(tx, organizationId);
        const date = new Date(`${input.date}T00:00:00.000Z`);
        const row = await tx.workspaceHoliday.create({ data: { organizationId, date, name: input.name }, select: { id: true, date: true, name: true, active: true, createdAt: true, updatedAt: true } });
        await this.appendAudit(tx, audit, organizationId, row.id, 'holiday.created', 'WorkspaceHoliday', 'date,name');
        return { ...row, date: isoDate(row.date) };
      });
    } catch (error) { this.mapConflict(error, 'WORKSPACE_HOLIDAY_EXISTS'); }
  }

  async updateHoliday(organizationId: string, id: string, input: Partial<WorkspaceHolidayInput>, audit: SchedulingAuditContext) {
    try {
      return await this.db.$transaction(async (tx) => {
        await this.lockWorkspace(tx, organizationId);
        const date = input.date === undefined ? undefined : new Date(`${input.date}T00:00:00.000Z`);
        const row = await tx.workspaceHoliday.update({ where: { id, organizationId }, data: { ...(date ? { date } : {}), ...(input.name === undefined ? {} : { name: input.name }) }, select: { id: true, date: true, name: true, active: true, createdAt: true, updatedAt: true } });
        await this.appendAudit(tx, audit, organizationId, id, 'holiday.updated', 'WorkspaceHoliday', Object.keys(input).sort().join(','));
        return { ...row, date: isoDate(row.date) };
      });
    } catch (error) { this.mapMutationError(error, 'WORKSPACE_HOLIDAY_NOT_FOUND', 'WORKSPACE_HOLIDAY_EXISTS'); }
  }

  async setHolidayActive(organizationId: string, id: string, active: boolean, audit: SchedulingAuditContext) {
    try {
      return await this.db.$transaction(async (tx) => {
        await this.lockWorkspace(tx, organizationId);
        const row = await tx.workspaceHoliday.update({ where: { id, organizationId }, data: { active }, select: { id: true, date: true, name: true, active: true, createdAt: true, updatedAt: true } });
        await this.appendAudit(tx, audit, organizationId, id, `holiday.${active ? 'activated' : 'deactivated'}`, 'WorkspaceHoliday', 'active');
        return { ...row, date: isoDate(row.date) };
      });
    } catch (error) { this.mapMutationError(error, 'WORKSPACE_HOLIDAY_NOT_FOUND', 'WORKSPACE_HOLIDAY_EXISTS'); }
  }

  async listDailyNeeds(organizationId: string, from: string, to: string) {
    const organization = await this.db.organization.findUnique({ where: { id: organizationId }, select: { timezone: true } });
    if (!organization) throw new NotFoundException('WORKSPACE_NOT_FOUND');
    const fromDate = new Date(`${from}T00:00:00.000Z`);
    const toDate = new Date(`${to}T00:00:00.000Z`);
    const [rows, holidays] = await Promise.all([
      this.db.shiftNeedRule.findMany({
        where: { organizationId, active: true, shiftType: { active: true } },
        include: { shiftType: { select: shiftTypeSelect } },
        orderBy: [{ shiftType: { startMinute: 'asc' } }, { dayType: 'asc' }, { weekday: 'asc' }, { profession: 'asc' }, { requiredSkillCode: 'asc' }],
      }),
      this.db.workspaceHoliday.findMany({ where: { organizationId, active: true, date: { gte: fromDate, lte: toDate } }, select: { date: true } }),
    ]);
    const rules: DailyNeedRule[] = rows.map((row) => ({
      id: row.id,
      shiftTypeId: row.shiftTypeId,
      dayType: row.dayType,
      weekday: row.weekday,
      requiredCount: row.requiredCount,
      profession: row.profession ?? undefined,
      jobCategoryId: row.jobCategoryId,
      requiredSkillCode: row.requiredSkillCode,
      active: row.active,
    }));
    const projected = dailyNeedRules(rules, holidays.map(({ date }) => isoDate(date)), from, to);
    const ruleById = new Map(rows.map((row) => [row.id, row]));
    return {
      from,
      to,
      timezone: organization.timezone,
      items: projected.map((item) => {
        const source = ruleById.get(item.ruleId)!;
        return {
          localDate: item.localDate,
          timezone: organization.timezone,
          isHoliday: item.isHoliday,
          ruleId: item.ruleId,
          shiftType: source.shiftType,
          requiredCount: item.requiredCount,
          profession: item.profession,
          jobCategoryId: source.jobCategoryId,
          requiredSkillCode: item.requiredSkillCode,
          dayType: item.dayType,
        };
      }),
    };
  }

  private ruleIdentity(organizationId: string, input: ShiftNeedRuleInput) {
    return {
      organizationId,
      shiftTypeId: input.shiftTypeId,
      dayType: input.dayType as ShiftNeedDayType,
      weekday: input.weekday ?? null,
      ...(input.jobCategoryId ? { jobCategoryId: input.jobCategoryId } : { profession: input.profession }),
      requiredSkillCode: input.requiredSkillCode ?? null,
    };
  }

  private async resolveRuleCategory(
    tx: Prisma.TransactionClient, organizationId: string,
    profession?: ShiftNeedRuleInput['profession'], categoryId?: string,
  ): Promise<{ id: string; profession: ShiftNeedRuleInput['profession'] | null }> {
    const organization = await tx.organization.findUnique({
      where: { id: organizationId }, select: { industryProfile: { select: { code: true } } },
    });
    if (!organization) throw new NotFoundException('WORKSPACE_NOT_FOUND');
    const industry = organization.industryProfile?.code ?? 'HEALTHCARE';
    if (industry !== 'HEALTHCARE' && profession) throw new BadRequestException('JOB_CATEGORY_REQUIRED_FOR_SECTOR');
    const category = categoryId
      ? await tx.jobCategory.findFirst({ where: { id: categoryId, organizationId, active: true } })
      : profession ? await tx.jobCategory.findUnique({ where: { organizationId_code: { organizationId, code: profession } } }) : null;
    if (!category?.active) throw new BadRequestException('JOB_CATEGORY_NOT_IN_WORKSPACE');
    if (industry === 'HEALTHCARE') {
      const allowed = ['DOCTOR', 'NURSE', 'MIDWIFE', 'TECHNICIAN', 'OTHER'] as const;
      if (!allowed.some(code => code === category.code)) throw new BadRequestException('HEALTHCARE_CATEGORY_UNSUPPORTED');
      if (profession && profession !== category.code) throw new BadRequestException('JOB_CATEGORY_PROFESSION_CONFLICT');
      return { id: category.id, profession: category.code as ShiftNeedRuleInput['profession'] };
    }
    return { id: category.id, profession: null };
  }

  private async assertShiftType(tx: Prisma.TransactionClient, organizationId: string, id: string, requireActive = false): Promise<void> {
    const row = await tx.shiftType.findFirst({ where: { id, organizationId, ...(requireActive ? { active: true } : {}) }, select: { id: true } });
    if (!row) throw new NotFoundException('SHIFT_TYPE_NOT_FOUND');
  }

  private async lockWorkspace(tx: Prisma.TransactionClient, organizationId: string): Promise<void> {
    await tx.$queryRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${organizationId}, 0)) IS NULL AS locked`);
  }

  private async appendAudit(
    tx: Prisma.TransactionClient,
    audit: SchedulingAuditContext,
    organizationId: string,
    aggregateId: string,
    action: string,
    aggregateType: 'ShiftType' | 'ShiftNeedRule' | 'WorkspaceHoliday',
    changedFields: string,
  ): Promise<void> {
    await this.auditOutbox.append(tx, {
      eventId: audit.eventId,
      actorId: audit.actorId,
      organizationId,
      action: `scheduling.${action}`,
      eventType: `scheduling.${action}`,
      aggregateType,
      aggregateId,
      correlationId: audit.correlationId,
      requestId: audit.requestId,
      payload: { changedFields },
    });
  }

  private mapConflict(error: unknown, conflictCode: string): never {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new ConflictException(conflictCode);
    throw error;
  }

  private mapMutationError(error: unknown, notFoundCode: string, conflictCode: string): never {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') throw new NotFoundException(notFoundCode);
    this.mapConflict(error, conflictCode);
  }
}

function isoDate(value: Date): string {
  return value.toISOString().slice(0, 10);
}
