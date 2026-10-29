export type RuleEngineDayType = 'WEEKDAY' | 'WEEKEND' | 'HOLIDAY';
export type RuleEnginePeriod = 'DAY' | 'NIGHT';
export type RuleEnginePreferenceCode = 'DAY' | 'NIGHT' | 'WEEKEND';

export interface RuleEngineEmployee {
  readonly id: string;
  readonly profession: string;
  readonly skills: readonly string[];
  readonly fte: number;
  readonly active: boolean;
}

export interface RuleEngineShift {
  readonly id: string;
  readonly startsAt: Date | string;
  readonly endsAt: Date | string;
  readonly localDate: string;
  readonly dayType: RuleEngineDayType;
  readonly period: RuleEnginePeriod;
  readonly requiredCount: number;
  readonly profession: string;
  readonly requiredSkillCode?: string | null;
}

export interface RuleEngineAssignment {
  readonly employeeId: string;
  readonly shiftId: string;
}

export interface RuleEngineDuty {
  readonly employeeId: string;
  readonly startsAt: Date | string;
  readonly endsAt: Date | string;
  readonly localDate: string;
}

export interface RuleEnginePeriodRecord {
  readonly employeeId: string;
  readonly startsAt: Date | string;
  readonly endsAt: Date | string;
}

export interface RuleEnginePreferenceRecord extends RuleEnginePeriodRecord {
  readonly code: RuleEnginePreferenceCode;
  readonly weight: number;
}

export interface RuleEngineInput {
  readonly snapshot: {
    readonly minimumRestMinutes: number;
    readonly maximumWorkMinutesPerRolling7Days: number;
    readonly maximumConsecutiveShiftDays: number;
    readonly fairnessWeights: { readonly night: number; readonly weekend: number; readonly holiday?: number; readonly preference?: number };
    readonly requiredQualifications: readonly { readonly profession: string; readonly skillCode: string }[];
  };
  readonly employees: readonly RuleEngineEmployee[];
  readonly shifts: readonly RuleEngineShift[];
  readonly assignments: readonly RuleEngineAssignment[];
  readonly lockedAssignments?: readonly RuleEngineDuty[];
  readonly approvedAbsences: readonly RuleEnginePeriodRecord[];
  readonly unavailablePeriods: readonly RuleEnginePeriodRecord[];
  readonly preferences: readonly RuleEnginePreferenceRecord[];
}

export interface RuleViolation {
  readonly code: 'NO_OVERLAPPING_SHIFTS' | 'MINIMUM_REST' | 'STAFF_QUALIFICATION' | 'APPROVED_LEAVE'
    | 'UNAVAILABLE_PERIOD' | 'MINIMUM_COVERAGE' | 'MAX_WEEKLY_MINUTES' | 'MAX_CONSECUTIVE_DAYS';
  readonly employeeId?: string;
  readonly shiftId?: string;
}

export interface SoftObjectiveResult {
  readonly weight: number;
  readonly deviationMinutesPerFte?: number;
  readonly satisfiedWeight?: number;
  readonly totalPreferenceWeight?: number;
  readonly penalty: number;
}

export interface SchedulingRuleEvaluation {
  readonly hardViolations: readonly RuleViolation[];
  readonly softObjectives: Readonly<{
    NIGHT_BALANCE: SoftObjectiveResult;
    WEEKEND_BALANCE: SoftObjectiveResult;
    HOLIDAY_BALANCE: SoftObjectiveResult;
    STAFF_PREFERENCE: SoftObjectiveResult;
  }>;
}

const WEEK_MINUTES = 7 * 24 * 60;
const KNOWN_PERIODS = new Set(['DAY', 'NIGHT']);
const KNOWN_DAY_TYPES = new Set(['WEEKDAY', 'WEEKEND', 'HOLIDAY']);

export function evaluateSchedulingRules(input: RuleEngineInput): SchedulingRuleEvaluation {
  validatePolicy(input.snapshot);
  const employees = new Map<string, RuleEngineEmployee>();
  for (const employee of input.employees) {
    if (!employee.id || employees.has(employee.id) || !Number.isFinite(employee.fte) || employee.fte < 0 || employee.fte > 1) {
      throw new Error('RULE_ENGINE_EMPLOYEE_INVALID');
    }
    employees.set(employee.id, employee);
  }
  const shifts = new Map<string, NormalizedShift>();
  for (const shift of input.shifts) {
    if (!shift.id || shifts.has(shift.id) || !Number.isInteger(shift.requiredCount) || shift.requiredCount < 1
      || !KNOWN_PERIODS.has(shift.period) || !KNOWN_DAY_TYPES.has(shift.dayType) || !validLocalDate(shift.localDate)) {
      throw new Error('RULE_ENGINE_SHIFT_INVALID');
    }
    shifts.set(shift.id, { ...shift, start: millis(shift.startsAt), end: millis(shift.endsAt) });
    if (millis(shift.endsAt) <= millis(shift.startsAt)) throw new Error('RULE_ENGINE_SHIFT_INVALID');
  }
  validatePeriodRecords(input.approvedAbsences, employees);
  validatePeriodRecords(input.unavailablePeriods, employees);

  const violations: RuleViolation[] = [];
  const assignedByShift = new Map<string, RuleEngineEmployee[]>();
  const dutiesByEmployee = new Map<string, RuleEngineDuty[]>();
  const assignmentPairs = new Set<string>();
  const assignedShifts: Array<{ employee: RuleEngineEmployee; shift: NormalizedShift }> = [];
  for (const assignment of input.assignments) {
    const employee = employees.get(assignment.employeeId);
    const shift = shifts.get(assignment.shiftId);
    if (!employee) throw new Error('RULE_ENGINE_EMPLOYEE_UNKNOWN');
    if (!shift) throw new Error('RULE_ENGINE_SHIFT_UNKNOWN');
    const pair = `${employee.id}\0${shift.id}`;
    if (assignmentPairs.has(pair)) throw new Error('RULE_ENGINE_ASSIGNMENT_DUPLICATE');
    assignmentPairs.add(pair);
    assignedByShift.set(shift.id, [...(assignedByShift.get(shift.id) ?? []), employee]);
    if (!employee.active) violations.push({ code: 'STAFF_QUALIFICATION', employeeId: employee.id, shiftId: shift.id });
    const requiredSkills = [shift.requiredSkillCode, ...input.snapshot.requiredQualifications
      .filter((rule) => rule.profession === shift.profession).map((rule) => rule.skillCode)]
      .filter((skill): skill is string => typeof skill === 'string');
    if (employee.profession !== shift.profession || requiredSkills.some((skill) => !employee.skills.includes(skill))) {
      violations.push({ code: 'STAFF_QUALIFICATION', employeeId: employee.id, shiftId: shift.id });
    }
    const duty = { employeeId: employee.id, startsAt: shift.startsAt, endsAt: shift.endsAt, localDate: shift.localDate };
    dutiesByEmployee.set(employee.id, [...(dutiesByEmployee.get(employee.id) ?? []), duty]);
    assignedShifts.push({ employee, shift });

    if (input.approvedAbsences.some((period) => period.employeeId === employee.id && overlaps(shift.start, shift.end, period))) {
      violations.push({ code: 'APPROVED_LEAVE', employeeId: employee.id, shiftId: shift.id });
    }
    if (input.unavailablePeriods.some((period) => period.employeeId === employee.id && overlaps(shift.start, shift.end, period))) {
      violations.push({ code: 'UNAVAILABLE_PERIOD', employeeId: employee.id, shiftId: shift.id });
    }
  }

  for (const shift of shifts.values()) {
    if ((assignedByShift.get(shift.id)?.length ?? 0) < shift.requiredCount) violations.push({ code: 'MINIMUM_COVERAGE', shiftId: shift.id });
  }

  const allDuties = [...(input.lockedAssignments ?? []), ...assignedShifts.map(({ employee, shift }) => ({
    employeeId: employee.id, startsAt: shift.startsAt, endsAt: shift.endsAt, localDate: shift.localDate,
  }))];
  validateDutyRecords(allDuties, employees);
  for (const employee of employees.values()) {
    const duties = allDuties.filter((duty) => duty.employeeId === employee.id).sort((a, b) => millis(a.startsAt) - millis(b.startsAt));
    for (let left = 0; left < duties.length; left += 1) {
      for (let right = left + 1; right < duties.length; right += 1) {
        const gap = gapMinutes(duties[left]!, duties[right]!);
        if (gap === null) violations.push({ code: 'NO_OVERLAPPING_SHIFTS', employeeId: employee.id });
        else if (gap < input.snapshot.minimumRestMinutes) violations.push({ code: 'MINIMUM_REST', employeeId: employee.id });
      }
    }
    if (input.snapshot.maximumWorkMinutesPerRolling7Days > 0 && exceedsRollingWorkCap(duties, input.snapshot.maximumWorkMinutesPerRolling7Days)) {
      violations.push({ code: 'MAX_WEEKLY_MINUTES', employeeId: employee.id });
    }
    if (exceedsConsecutiveDays(duties, input.snapshot.maximumConsecutiveShiftDays)) violations.push({ code: 'MAX_CONSECUTIVE_DAYS', employeeId: employee.id });
  }

  const softObjectives = Object.freeze({
    NIGHT_BALANCE: calculateBalance('NIGHT', assignedShifts, employees, input.snapshot.fairnessWeights.night),
    WEEKEND_BALANCE: calculateBalance('WEEKEND', assignedShifts, employees, input.snapshot.fairnessWeights.weekend),
    HOLIDAY_BALANCE: calculateBalance('HOLIDAY', assignedShifts, employees, input.snapshot.fairnessWeights.holiday ?? 0),
    STAFF_PREFERENCE: calculatePreferenceObjective(input.preferences, assignedShifts, input.snapshot.fairnessWeights.preference ?? 0, employees),
  });
  const uniqueViolations = new Map<string, RuleViolation>();
  for (const item of violations) uniqueViolations.set(`${item.code}\0${item.employeeId ?? ''}\0${item.shiftId ?? ''}`, item);
  const hardViolations = [...uniqueViolations.values()].sort((a, b) => a.code.localeCompare(b.code) || (a.employeeId ?? '').localeCompare(b.employeeId ?? '') || (a.shiftId ?? '').localeCompare(b.shiftId ?? ''));
  return Object.freeze({ hardViolations: Object.freeze(hardViolations), softObjectives });
}

interface NormalizedShift extends RuleEngineShift { readonly start: number; readonly end: number }

function validatePolicy(policy: RuleEngineInput['snapshot']): void {
  if (!Number.isInteger(policy.minimumRestMinutes) || policy.minimumRestMinutes < 0 || policy.minimumRestMinutes > 4320
    || !Number.isInteger(policy.maximumWorkMinutesPerRolling7Days) || policy.maximumWorkMinutesPerRolling7Days < 60 || policy.maximumWorkMinutesPerRolling7Days > 10080
    || !Number.isInteger(policy.maximumConsecutiveShiftDays) || policy.maximumConsecutiveShiftDays < 1 || policy.maximumConsecutiveShiftDays > 14
    || !Object.values(policy.fairnessWeights).every((weight) => Number.isInteger(weight) && weight >= 0 && weight <= 100)) {
    throw new Error('RULE_ENGINE_POLICY_INVALID');
  }
}

function validateDutyRecords(duties: readonly RuleEngineDuty[], employees: ReadonlyMap<string, RuleEngineEmployee>): void {
  for (const duty of duties) {
    if (!employees.has(duty.employeeId)) throw new Error('RULE_ENGINE_EMPLOYEE_UNKNOWN');
    if (!validLocalDate(duty.localDate) || millis(duty.endsAt) <= millis(duty.startsAt)) throw new Error('RULE_ENGINE_DUTY_INVALID');
  }
}

function validatePeriodRecords(periods: readonly RuleEnginePeriodRecord[], employees: ReadonlyMap<string, RuleEngineEmployee>): void {
  for (const period of periods) {
    if (!employees.has(period.employeeId)) throw new Error('RULE_ENGINE_EMPLOYEE_UNKNOWN');
    if (millis(period.endsAt) <= millis(period.startsAt)) throw new Error('RULE_ENGINE_PERIOD_INVALID');
  }
}

function calculateBalance(
  category: 'NIGHT' | 'WEEKEND' | 'HOLIDAY',
  assignments: readonly { employee: RuleEngineEmployee; shift: NormalizedShift }[],
  employees: ReadonlyMap<string, RuleEngineEmployee>,
  weight: number,
): SoftObjectiveResult {
  const eligible = [...employees.values()].filter((employee) => employee.active && employee.fte > 0);
  const minutesPerFte = eligible.map((employee) => assignments
    .filter(({ employee: assigned, shift }) => assigned.id === employee.id
      && (category === 'NIGHT' ? shift.period === 'NIGHT' : shift.dayType === category))
    .reduce((sum, { shift }) => sum + (shift.end - shift.start) / 60000, 0) / employee.fte);
  const deviation = minutesPerFte.length ? Math.max(...minutesPerFte) - Math.min(...minutesPerFte) : 0;
  return Object.freeze({ weight, deviationMinutesPerFte: deviation, penalty: deviation * weight / 100 });
}

function calculatePreferenceObjective(
  preferences: readonly RuleEnginePreferenceRecord[],
  assignments: readonly { employee: RuleEngineEmployee; shift: NormalizedShift }[],
  weight: number,
  employees: ReadonlyMap<string, RuleEngineEmployee>,
): SoftObjectiveResult {
  let totalPreferenceWeight = 0;
  let satisfiedWeight = 0;
  for (const preference of preferences) {
    if (!employees.has(preference.employeeId)) throw new Error('RULE_ENGINE_EMPLOYEE_UNKNOWN');
    if (!Number.isInteger(preference.weight) || preference.weight < 1 || preference.weight > 5) throw new Error('RULE_ENGINE_PREFERENCE_INVALID');
    const start = millis(preference.startsAt);
    const end = millis(preference.endsAt);
    if (end <= start || !['DAY', 'NIGHT', 'WEEKEND'].includes(preference.code)) throw new Error('RULE_ENGINE_PREFERENCE_INVALID');
    totalPreferenceWeight += preference.weight;
    const satisfied = assignments.some(({ employee, shift }) => employee.id === preference.employeeId
      && overlaps(shift.start, shift.end, preference)
      && (preference.code === 'WEEKEND' ? shift.dayType === 'WEEKEND' : shift.period === preference.code));
    if (satisfied) satisfiedWeight += preference.weight;
  }
  const unsatisfiedWeight = totalPreferenceWeight - satisfiedWeight;
  return Object.freeze({ weight, satisfiedWeight, totalPreferenceWeight, penalty: unsatisfiedWeight * weight / 100 });
}

function exceedsRollingWorkCap(duties: readonly RuleEngineDuty[], maximumMinutes: number): boolean {
  const windows = new Set<number>();
  for (const duty of duties) {
    const start = millis(duty.startsAt);
    const end = millis(duty.endsAt);
    windows.add(start);
    windows.add(end - WEEK_MINUTES * 60000);
  }
  return [...windows].some((windowStart) => {
    const windowEnd = windowStart + WEEK_MINUTES * 60000;
    const minutes = duties.reduce((sum, duty) => sum + Math.max(0, Math.min(millis(duty.endsAt), windowEnd) - Math.max(millis(duty.startsAt), windowStart)) / 60000, 0);
    return minutes > maximumMinutes;
  });
}

function exceedsConsecutiveDays(duties: readonly RuleEngineDuty[], maximumDays: number): boolean {
  const dates = [...new Set(duties.map(({ localDate }) => dateOrdinal(localDate)))].sort((a, b) => a - b);
  let streak = 0;
  let previous: number | undefined;
  for (const date of dates) {
    streak = previous !== undefined && date === previous + 1 ? streak + 1 : 1;
    if (streak > maximumDays) return true;
    previous = date;
  }
  return false;
}

function overlaps(start: number, end: number, period: RuleEnginePeriodRecord): boolean {
  return start < millis(period.endsAt) && millis(period.startsAt) < end;
}

function gapMinutes(left: RuleEngineDuty, right: RuleEngineDuty): number | null {
  const leftStart = millis(left.startsAt); const leftEnd = millis(left.endsAt);
  const rightStart = millis(right.startsAt); const rightEnd = millis(right.endsAt);
  if (leftStart < rightEnd && rightStart < leftEnd) return null;
  return (leftEnd <= rightStart ? rightStart - leftEnd : leftStart - rightEnd) / 60000;
}

function millis(value: Date | string): number {
  const result = value instanceof Date ? value.getTime() : new Date(value).getTime();
  if (!Number.isFinite(result)) throw new Error('RULE_ENGINE_DATE_INVALID');
  return result;
}

function validLocalDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/u.test(value) && Number.isFinite(dateOrdinal(value));
}

function dateOrdinal(value: string): number {
  const date = new Date(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) throw new Error('RULE_ENGINE_DATE_INVALID');
  return Math.floor(date.getTime() / 86400000);
}
