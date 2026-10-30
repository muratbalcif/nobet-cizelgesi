import { normalizeSkillLabel } from '../../../shared/domain/skill-label';

export type ShiftPeriod = 'DAY' | 'NIGHT';
export type NeedDayType = 'WEEKDAY' | 'WEEKEND' | 'HOLIDAY';

export interface ShiftTypeTimeInput {
  readonly startMinute: number;
  readonly durationMinutes: number;
}

export interface NeedRuleInput {
  readonly dayType: NeedDayType;
  readonly weekday?: number | null;
  readonly requiredCount: number;
  readonly profession?: string;
  readonly jobCategoryId?: string | null;
  readonly requiredSkillCode?: string | null;
}

export interface DailyNeedRule extends NeedRuleInput {
  readonly id: string;
  readonly shiftTypeId: string;
  readonly active: boolean;
}

export function validateShiftType(input: ShiftTypeTimeInput): void {
  if (!Number.isInteger(input.startMinute) || input.startMinute < 0 || input.startMinute > 1439
    || !Number.isInteger(input.durationMinutes) || input.durationMinutes < 60 || input.durationMinutes > 1440) {
    throw new Error('SHIFT_TIME_INVALID');
  }
}

export function validateNeedRule(input: NeedRuleInput): void {
  if (!['WEEKDAY', 'WEEKEND', 'HOLIDAY'].includes(input.dayType)) throw new Error('SHIFT_NEED_DAY_TYPE_INVALID');
  if (!Number.isInteger(input.requiredCount) || input.requiredCount < 1 || input.requiredCount > 99) {
    throw new Error('SHIFT_NEED_COUNT_INVALID');
  }
  if (input.profession !== undefined && !['DOCTOR', 'NURSE', 'MIDWIFE', 'TECHNICIAN', 'OTHER'].includes(input.profession)) throw new Error('SHIFT_NEED_PROFESSION_INVALID');
  if (!input.profession && !input.jobCategoryId) throw new Error('SHIFT_NEED_CATEGORY_REQUIRED');
  const weekday = input.weekday ?? null;
  if (weekday !== null) {
    const inScope = Number.isInteger(weekday)
      && (input.dayType === 'WEEKDAY' ? weekday >= 1 && weekday <= 5
        : input.dayType === 'WEEKEND' ? weekday >= 6 && weekday <= 7 : false);
    if (!inScope) throw new Error('SHIFT_NEED_WEEKDAY_INVALID');
  }
  if (input.requiredSkillCode != null) {
    try { normalizeSkillLabel(input.requiredSkillCode); }
    catch { throw new Error('SHIFT_SKILL_CODE_INVALID'); }
  }
}

export function dailyNeedRules(
  rules: readonly DailyNeedRule[],
  holidayDates: readonly string[],
  from: string,
  to: string,
): Array<DailyNeedRule & { localDate: string; isHoliday: boolean; ruleId: string }> {
  const holidays = new Set(holidayDates);
  const active = rules.filter((rule) => rule.active);
  const output: Array<DailyNeedRule & { localDate: string; isHoliday: boolean; ruleId: string }> = [];
  for (let cursor = parseDate(from), end = parseDate(to); cursor.getTime() <= end.getTime(); cursor.setUTCDate(cursor.getUTCDate() + 1)) {
    const localDate = formatDate(cursor);
    const isHoliday = holidays.has(localDate);
    const isoWeekday = cursor.getUTCDay() === 0 ? 7 : cursor.getUTCDay();
    const regularDayType: NeedDayType = isoWeekday >= 6 ? 'WEEKEND' : 'WEEKDAY';
    const holidayRules = isHoliday ? active.filter((rule) => rule.dayType === 'HOLIDAY') : [];
    const matching = holidayRules.length ? holidayRules : active.filter((rule) => rule.dayType === regularDayType);
    const specifics = new Set(matching.filter((rule) => rule.weekday === isoWeekday).map(requirementKey));
    for (const rule of matching) {
      if (rule.weekday !== null && rule.weekday !== undefined && rule.weekday !== isoWeekday) continue;
      if (rule.weekday == null && specifics.has(requirementKey(rule))) continue;
      output.push({ ...rule, localDate, isHoliday, ruleId: rule.id });
    }
  }
  return output;
}

function requirementKey(rule: DailyNeedRule): string {
  return `${rule.shiftTypeId}\0${rule.jobCategoryId ?? rule.profession ?? ''}\0${rule.requiredSkillCode?.toUpperCase() ?? ''}`;
}

function parseDate(value: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error('SHIFT_PLAN_DATE_INVALID');
  const date = new Date(`${value}T00:00:00.000Z`);
  if (formatDate(date) !== value) throw new Error('SHIFT_PLAN_DATE_INVALID');
  return date;
}

function formatDate(value: Date): string {
  return value.toISOString().slice(0, 10);
}
