export type LeaveStatus = 'REQUESTED' | 'APPROVED' | 'REJECTED';
export type AvailabilityKind = 'UNAVAILABLE' | 'PREFERENCE';
export type PreferenceCode = 'DAY' | 'NIGHT' | 'WEEKEND';

export interface Period {
  readonly startsAt: Date;
  readonly endsAt: Date;
}

export interface LeavePeriod extends Period {
  readonly employeeId: string;
  readonly status: LeaveStatus;
}

export interface AvailabilityRecord extends Period {
  readonly employeeId: string;
  readonly kind: AvailabilityKind;
  readonly preferenceCode?: string | null;
  readonly weight?: number | null;
}

export interface SolverAvailability {
  readonly approvedAbsences: readonly { employeeId: string; startsAt: Date; endsAt: Date }[];
  readonly unavailablePeriods: readonly { employeeId: string; startsAt: Date; endsAt: Date }[];
  readonly preferences: readonly { employeeId: string; code: PreferenceCode; startsAt: Date; endsAt: Date; weight: number }[];
}

export function assertValidPeriod(startsAt: Date, endsAt: Date): void {
  if (!(startsAt instanceof Date) || !(endsAt instanceof Date)
    || !Number.isFinite(startsAt.getTime()) || !Number.isFinite(endsAt.getTime())
    || startsAt.getTime() >= endsAt.getTime()) {
    throw new Error('AVAILABILITY_PERIOD_INVALID');
  }
}

/** Periods are half-open [start, end), so adjacent records never overlap. */
export function periodsOverlap(a: Period, b: Period): boolean {
  return a.startsAt.getTime() < b.endsAt.getTime() && b.startsAt.getTime() < a.endsAt.getTime();
}

export function assertLeaveDoesNotConflict(candidate: LeavePeriod, existing: readonly LeavePeriod[]): void {
  if (existing.some((leave) => leave.employeeId === candidate.employeeId
    && leave.status !== 'REJECTED' && periodsOverlap(candidate, leave))) {
    throw new Error('LEAVE_PERIOD_CONFLICT');
  }
}

export function assertValidPreference(code: string, weight: number): asserts code is PreferenceCode {
  if (!['DAY', 'NIGHT', 'WEEKEND'].includes(code) || !Number.isInteger(weight) || weight < 1 || weight > 5) {
    throw new Error('AVAILABILITY_PREFERENCE_INVALID');
  }
}

function hardBlockKey(row: { employeeId: string; startsAt: Date; endsAt: Date }): string {
  return `${row.employeeId}:${row.startsAt.toISOString()}:${row.endsAt.toISOString()}`;
}

export function buildSolverAvailability(approvedLeaves: readonly LeavePeriod[], availability: readonly AvailabilityRecord[]): SolverAvailability {
  const hardBlocks = new Map<string, { employeeId: string; startsAt: Date; endsAt: Date }>();
  for (const leave of approvedLeaves) {
    if (leave.status !== 'APPROVED') continue;
    const block = { employeeId: leave.employeeId, startsAt: leave.startsAt, endsAt: leave.endsAt };
    hardBlocks.set(hardBlockKey(block), block);
  }
  const unavailable = new Map<string, { employeeId: string; startsAt: Date; endsAt: Date }>();
  const preferences: { employeeId: string; code: PreferenceCode; startsAt: Date; endsAt: Date; weight: number }[] = [];
  for (const record of availability) {
    if (record.kind === 'UNAVAILABLE') {
      const block = { employeeId: record.employeeId, startsAt: record.startsAt, endsAt: record.endsAt };
      const key = hardBlockKey(block);
      if (!hardBlocks.has(key)) unavailable.set(key, block);
      continue;
    }
    if (!record.preferenceCode || record.weight === null || record.weight === undefined) continue;
    assertValidPreference(record.preferenceCode, record.weight);
    preferences.push({ employeeId: record.employeeId, code: record.preferenceCode, startsAt: record.startsAt, endsAt: record.endsAt, weight: record.weight });
  }
  const sort = <T extends { employeeId: string; startsAt: Date }>(rows: T[]) => rows.sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime() || a.employeeId.localeCompare(b.employeeId));
  return { approvedAbsences: sort([...hardBlocks.values()]), unavailablePeriods: sort([...unavailable.values()]), preferences: sort(preferences) };
}
