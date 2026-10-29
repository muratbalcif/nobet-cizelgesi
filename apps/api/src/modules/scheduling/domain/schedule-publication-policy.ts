export interface PublicationPolicy {
  readonly minimumRestMinutes: number;
  readonly maximumWorkMinutesPerRolling7Days: number;
  readonly maximumConsecutiveShiftDays: number;
  readonly requiredQualifications: readonly { readonly profession: string; readonly skillCode: string }[];
}

export interface PublicationEmployee {
  readonly id: string;
  readonly active: boolean;
  readonly profession: string;
  readonly fte: number;
  readonly skills: readonly string[];
}

export interface PublicationShift {
  readonly id: string;
  readonly startsAt: Date | string;
  readonly endsAt: Date | string;
  readonly localDate: string;
  readonly period: 'DAY' | 'NIGHT';
  readonly profession: string;
  readonly requiredCount: number;
  readonly requiredSkillCode: string | null;
}

export interface PublicationDuty {
  readonly employeeId: string;
  readonly startsAt: Date | string;
  readonly endsAt: Date | string;
  readonly localDate: string;
}

export interface PublicationPeriod {
  readonly employeeId: string;
  readonly startsAt: Date | string;
  readonly endsAt: Date | string;
}

export interface PublicationCandidate {
  readonly policy: PublicationPolicy;
  readonly employees: readonly PublicationEmployee[];
  readonly shifts: readonly PublicationShift[];
  readonly assignments: readonly { readonly employeeId: string; readonly shiftId: string }[];
  readonly approvedAbsences: readonly PublicationPeriod[];
  readonly unavailablePeriods: readonly PublicationPeriod[];
  readonly publishedDuties: readonly PublicationDuty[];
}

export interface PublicationViolation { readonly code: string; readonly employeeId?: string; readonly shiftId?: string }

/** Rechecks the concrete assignments against current source records before a revision is locked. */
export function validateScheduleForPublication(input: PublicationCandidate): PublicationViolation[] {
  const violations: PublicationViolation[] = [];
  const policy = input.policy;
  if (!Number.isInteger(policy.minimumRestMinutes) || policy.minimumRestMinutes < 0 || policy.minimumRestMinutes > 4320
    || !Number.isInteger(policy.maximumWorkMinutesPerRolling7Days) || policy.maximumWorkMinutesPerRolling7Days < 60
    || policy.maximumWorkMinutesPerRolling7Days > 10080 || !Number.isInteger(policy.maximumConsecutiveShiftDays)
    || policy.maximumConsecutiveShiftDays < 1 || policy.maximumConsecutiveShiftDays > 14) {
    return [{ code: 'RULE_SET_INVALID' }];
  }
  const employees = new Map(input.employees.map((employee) => [employee.id, employee]));
  const shifts = new Map(input.shifts.map((shift) => [shift.id, shift]));
  if (employees.size !== input.employees.length || shifts.size !== input.shifts.length) return [{ code: 'REVISION_INPUT_INVALID' }];
  const assignedByShift = new Map<string, string[]>();
  const pairs = new Set<string>();
  const candidateDuties: PublicationDuty[] = [];

  for (const assignment of input.assignments) {
    const employee = employees.get(assignment.employeeId);
    const shift = shifts.get(assignment.shiftId);
    if (!employee || !shift) { violations.push({ code: 'REVISION_ASSIGNMENT_INVALID', employeeId: assignment.employeeId, shiftId: assignment.shiftId }); continue; }
    const key = `${assignment.employeeId}\0${assignment.shiftId}`;
    if (pairs.has(key)) { violations.push({ code: 'DUPLICATE_ASSIGNMENT', employeeId: assignment.employeeId, shiftId: assignment.shiftId }); continue; }
    pairs.add(key);
    assignedByShift.set(shift.id, [...(assignedByShift.get(shift.id) ?? []), employee.id]);
    const requiredSkills = [shift.requiredSkillCode, ...policy.requiredQualifications.filter((item) => item.profession === shift.profession).map((item) => item.skillCode)]
      .filter((skill): skill is string => typeof skill === 'string');
    if (!employee.active || employee.profession !== shift.profession || requiredSkills.some((skill) => !employee.skills.includes(skill))) {
      violations.push({ code: 'STAFF_QUALIFICATION', employeeId: employee.id, shiftId: shift.id });
    }
    if (input.approvedAbsences.some((period) => period.employeeId === employee.id && overlaps(shift.startsAt, shift.endsAt, period))) {
      violations.push({ code: 'APPROVED_LEAVE', employeeId: employee.id, shiftId: shift.id });
    }
    if (input.unavailablePeriods.some((period) => period.employeeId === employee.id && overlaps(shift.startsAt, shift.endsAt, period))) {
      violations.push({ code: 'UNAVAILABLE_PERIOD', employeeId: employee.id, shiftId: shift.id });
    }
    candidateDuties.push({ employeeId: employee.id, startsAt: shift.startsAt, endsAt: shift.endsAt, localDate: shift.localDate });
  }

  for (const shift of input.shifts) {
    if (!Number.isInteger(shift.requiredCount) || shift.requiredCount < 1 || millis(shift.endsAt) <= millis(shift.startsAt)) {
      violations.push({ code: 'REVISION_SHIFT_INVALID', shiftId: shift.id });
      continue;
    }
    const count = assignedByShift.get(shift.id)?.length ?? 0;
    if (count < shift.requiredCount) violations.push({ code: 'MINIMUM_COVERAGE', shiftId: shift.id });
    if (count > shift.requiredCount) violations.push({ code: 'SHIFT_CAPACITY_EXCEEDED', shiftId: shift.id });
  }

  const duties = [...input.publishedDuties, ...candidateDuties];
  for (const employee of input.employees) {
    const employeeDuties = duties.filter((duty) => duty.employeeId === employee.id).sort((a, b) => millis(a.startsAt) - millis(b.startsAt));
    for (let left = 0; left < employeeDuties.length; left += 1) {
      for (let right = left + 1; right < employeeDuties.length; right += 1) {
        const a = employeeDuties[left]!; const b = employeeDuties[right]!;
        const gap = gapMinutes(a, b);
        if (gap === null) violations.push({ code: 'NO_OVERLAPPING_SHIFTS', employeeId: employee.id });
        else if (gap < policy.minimumRestMinutes) violations.push({ code: 'MINIMUM_REST', employeeId: employee.id });
      }
    }
    if (policy.maximumWorkMinutesPerRolling7Days > 0 && exceedsRollingWorkCap(employeeDuties, policy.maximumWorkMinutesPerRolling7Days)) {
      violations.push({ code: 'MAX_WEEKLY_MINUTES', employeeId: employee.id });
    }
    if (exceedsConsecutiveDays(employeeDuties, policy.maximumConsecutiveShiftDays)) {
      violations.push({ code: 'MAX_CONSECUTIVE_DAYS', employeeId: employee.id });
    }
  }
  const unique = new Map<string, PublicationViolation>();
  for (const violation of violations) unique.set(`${violation.code}\0${violation.employeeId ?? ''}\0${violation.shiftId ?? ''}`, violation);
  return [...unique.values()].sort((a, b) => a.code.localeCompare(b.code) || (a.employeeId ?? '').localeCompare(b.employeeId ?? '') || (a.shiftId ?? '').localeCompare(b.shiftId ?? ''));
}

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
function overlaps(aStart: Date | string, aEnd: Date | string, period: PublicationPeriod): boolean {
  return millis(aStart) < millis(period.endsAt) && millis(period.startsAt) < millis(aEnd);
}
function millis(value: Date | string): number { const result = value instanceof Date ? value.getTime() : new Date(value).getTime(); if (!Number.isFinite(result)) throw new Error('REVISION_INPUT_INVALID'); return result; }
function gapMinutes(a: PublicationDuty, b: PublicationDuty): number | null {
  const aStart = millis(a.startsAt); const aEnd = millis(a.endsAt); const bStart = millis(b.startsAt); const bEnd = millis(b.endsAt);
  if (aStart < bEnd && bStart < aEnd) return null;
  return (aEnd <= bStart ? bStart - aEnd : aStart - bEnd) / 60_000;
}
function exceedsRollingWorkCap(duties: readonly PublicationDuty[], maxMinutes: number): boolean {
  const candidates = new Set<number>();
  for (const duty of duties) { candidates.add(millis(duty.startsAt)); candidates.add(millis(duty.endsAt) - WEEK_MS); }
  return [...candidates].some((start) => duties.reduce((sum, duty) => sum + Math.max(0, Math.min(millis(duty.endsAt), start + WEEK_MS) - Math.max(millis(duty.startsAt), start)) / 60_000, 0) > maxMinutes);
}
function exceedsConsecutiveDays(duties: readonly PublicationDuty[], maxDays: number): boolean {
  const ordinals = [...new Set(duties.map(({ localDate }) => dateOrdinal(localDate)))].sort((a, b) => a - b);
  let streak = 0; let previous: number | undefined;
  for (const day of ordinals) { streak = previous !== undefined && day === previous + 1 ? streak + 1 : 1; if (streak > maxDays) return true; previous = day; }
  return false;
}
function dateOrdinal(value: string): number { const date = new Date(`${value}T00:00:00.000Z`); if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) throw new Error('REVISION_INPUT_INVALID'); return Math.floor(date.getTime() / 86_400_000); }
