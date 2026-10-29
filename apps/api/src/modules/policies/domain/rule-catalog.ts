/** Versioned, typed healthcare scheduling policy values. No legal defaults assumed. */
export interface SchedulingRulesV1 {
  readonly schemaVersion: 1;
  readonly minimumRestMinutes: number;
  readonly maximumMinutesPerWeek: number | null;
  readonly maximumConsecutiveDays: number | null;
  readonly allowUnverifiedExternalStaff: boolean;
  readonly fairness: {
    readonly totalShiftWeight: number;
    readonly nightWeight: number;
    readonly weekendWeight: number;
    readonly holidayWeight: number;
    readonly historyWeight: number;
  };
}

export const RULE_KEYS = [
  'MINIMUM_REST', 'MAX_WEEKLY_MINUTES', 'MAX_CONSECUTIVE_DAYS',
  'APPROVED_LEAVE', 'STAFF_SKILL', 'NO_OVERLAPPING_SHIFTS', 'MINIMUM_COVERAGE',
  'UNVERIFIED_EXTERNAL_STAFF', 'FAIRNESS_TOTAL', 'FAIRNESS_NIGHT',
  'FAIRNESS_WEEKEND', 'FAIRNESS_HOLIDAY', 'FAIRNESS_HISTORY',
] as const;

const safeInt = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;

export function validateRulesV1(data: unknown): SchedulingRulesV1 {
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('INVALID_RULESET');
  const obj = data as Record<string, unknown>;
  const expected = ['schemaVersion', 'minimumRestMinutes', 'maximumMinutesPerWeek', 'maximumConsecutiveDays', 'allowUnverifiedExternalStaff', 'fairness'];
  if (Object.keys(obj).some((key) => !expected.includes(key))) throw new Error('UNKNOWN_RULE');
  if (obj.schemaVersion !== 1) throw new Error('UNSUPPORTED_RULE_SCHEMA');
  if (!safeInt(obj.minimumRestMinutes, 0, 7 * 24 * 60)) throw new Error('INVALID_MINIMUM_REST');
  if (obj.maximumMinutesPerWeek !== null && !safeInt(obj.maximumMinutesPerWeek, 0, 7 * 24 * 60)) {
    throw new Error('INVALID_WEEKLY_CAP');
  }
  if (obj.maximumConsecutiveDays !== null && !safeInt(obj.maximumConsecutiveDays, 1, 31)) {
    throw new Error('INVALID_CONSECUTIVE_DAYS');
  }
  if (typeof obj.allowUnverifiedExternalStaff !== 'boolean') throw new Error('INVALID_EXTERNAL_POLICY');
  if (!obj.fairness || typeof obj.fairness !== 'object' || Array.isArray(obj.fairness)) throw new Error('INVALID_FAIRNESS');
  const fairness = obj.fairness as Record<string, unknown>;
  const keys = ['totalShiftWeight', 'nightWeight', 'weekendWeight', 'holidayWeight', 'historyWeight'];
  if (Object.keys(fairness).some((key) => !keys.includes(key)) ||
      keys.some((key) => !safeInt(fairness[key], 0, 1000))) throw new Error('INVALID_FAIRNESS');
  return Object.freeze({
    schemaVersion: 1 as const,
    minimumRestMinutes: obj.minimumRestMinutes as number,
    maximumMinutesPerWeek: obj.maximumMinutesPerWeek as number | null,
    maximumConsecutiveDays: obj.maximumConsecutiveDays as number | null,
    allowUnverifiedExternalStaff: obj.allowUnverifiedExternalStaff as boolean,
    fairness: Object.freeze({ ...fairness } as unknown as SchedulingRulesV1['fairness']),
  });
}
