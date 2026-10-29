import { ShiftInterval } from './shift-interval';

export interface DutyWindow {
  readonly employeeId: string;
  readonly interval: ShiftInterval;
}

/** A basic invariant; all qualifications, approved leave and cross-unit validation are separate policies. */
export function assertNoOverlappingDuty(candidate: DutyWindow, existing: readonly DutyWindow[]): void {
  if (existing.some((assignment) => assignment.employeeId === candidate.employeeId &&
    assignment.interval.overlaps(candidate.interval))) {
    throw new Error('EMPLOYEE_SHIFT_OVERLAP');
  }
}

export function assertMinimumRest(candidate: DutyWindow, existing: readonly DutyWindow[], minimumRestMinutes: number): void {
  if (!Number.isFinite(minimumRestMinutes) || minimumRestMinutes < 0) {
    throw new Error('INVALID_REST_POLICY');
  }
  for (const previous of existing) {
    if (previous.employeeId !== candidate.employeeId) continue;
    const gap = candidate.interval.gapMinutes(previous.interval);
    if (gap === null) throw new Error('EMPLOYEE_SHIFT_OVERLAP');
    if (gap < minimumRestMinutes) throw new Error('INSUFFICIENT_REST');
  }
}
