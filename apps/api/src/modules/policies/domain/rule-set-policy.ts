import { createHash } from 'node:crypto';

export type RuleProfession = 'DOCTOR' | 'NURSE' | 'MIDWIFE' | 'TECHNICIAN' | 'OTHER';

export interface RequiredQualification {
  readonly profession: RuleProfession;
  readonly skillCode: string;
}

export interface RuleSetSnapshot {
  readonly minimumRestMinutes: number;
  readonly maximumWorkMinutesPerRolling7Days: number;
  readonly maximumConsecutiveShiftDays: number;
  readonly fairnessWeights: {
    readonly weekend: number;
    readonly night: number;
  };
  readonly requiredQualifications: readonly RequiredQualification[];
}

const professions = new Set<RuleProfession>(['DOCTOR', 'NURSE', 'MIDWIFE', 'TECHNICIAN', 'OTHER']);
const snapshotFields = new Set(['minimumRestMinutes', 'maximumWorkMinutesPerRolling7Days', 'maximumConsecutiveShiftDays', 'fairnessWeights', 'requiredQualifications']);
const fairnessFields = new Set(['weekend', 'night']);
const qualificationFields = new Set(['profession', 'skillCode']);
const skillCodePattern = /^[A-Z0-9][A-Z0-9:_-]{0,63}$/;

export function validateRuleSetSnapshot(input: unknown): RuleSetSnapshot {
  if (!isRecord(input) || !hasExactlyKeys(input, snapshotFields)) throw new Error('RULE_SET_FIELDS_INVALID');

  const minimumRestMinutes = integerInRange(input.minimumRestMinutes, 0, 4320, 'RULE_SET_MINIMUM_REST_INVALID');
  const maximumWorkMinutesPerRolling7Days = integerInRange(input.maximumWorkMinutesPerRolling7Days, 60, 10080, 'RULE_SET_MAXIMUM_WORK_INVALID');
  const maximumConsecutiveShiftDays = integerInRange(input.maximumConsecutiveShiftDays, 1, 14, 'RULE_SET_CONSECUTIVE_SHIFTS_INVALID');

  if (!isRecord(input.fairnessWeights) || !hasExactlyKeys(input.fairnessWeights, fairnessFields)) {
    throw new Error('RULE_SET_FAIRNESS_FIELDS_INVALID');
  }
  const fairnessWeights = {
    weekend: integerInRange(input.fairnessWeights.weekend, 0, 100, 'RULE_SET_FAIRNESS_WEIGHT_INVALID'),
    night: integerInRange(input.fairnessWeights.night, 0, 100, 'RULE_SET_FAIRNESS_WEIGHT_INVALID'),
  };

  if (!Array.isArray(input.requiredQualifications)) throw new Error('RULE_SET_QUALIFICATIONS_INVALID');
  const requiredQualifications = input.requiredQualifications.map((value): RequiredQualification => {
    if (!isRecord(value) || !hasExactlyKeys(value, qualificationFields)) throw new Error('RULE_SET_QUALIFICATION_FIELDS_INVALID');
    if (typeof value.profession !== 'string' || !professions.has(value.profession as RuleProfession)) throw new Error('RULE_SET_PROFESSION_INVALID');
    if (typeof value.skillCode !== 'string') throw new Error('RULE_SET_SKILL_CODE_INVALID');
    const skillCode = value.skillCode.trim().toUpperCase();
    if (!skillCodePattern.test(skillCode)) throw new Error('RULE_SET_SKILL_CODE_INVALID');
    return { profession: value.profession as RuleProfession, skillCode };
  });

  requiredQualifications.sort((left, right) => compareAscii(left.profession, right.profession) || compareAscii(left.skillCode, right.skillCode));
  for (let index = 1; index < requiredQualifications.length; index += 1) {
    const previous = requiredQualifications[index - 1]!;
    const current = requiredQualifications[index]!;
    if (previous.profession === current.profession && previous.skillCode === current.skillCode) throw new Error('RULE_SET_QUALIFICATION_DUPLICATE');
  }

  return {
    minimumRestMinutes,
    maximumWorkMinutesPerRolling7Days,
    maximumConsecutiveShiftDays,
    fairnessWeights,
    requiredQualifications,
  };
}

export function canonicalRuleSetSnapshot(snapshot: RuleSetSnapshot): string {
  const normalized = validateRuleSetSnapshot(snapshot);
  return JSON.stringify({
    minimumRestMinutes: normalized.minimumRestMinutes,
    maximumWorkMinutesPerRolling7Days: normalized.maximumWorkMinutesPerRolling7Days,
    maximumConsecutiveShiftDays: normalized.maximumConsecutiveShiftDays,
    fairnessWeights: { weekend: normalized.fairnessWeights.weekend, night: normalized.fairnessWeights.night },
    requiredQualifications: normalized.requiredQualifications,
  });
}

export function checksumRuleSetSnapshot(snapshot: RuleSetSnapshot): string {
  return createHash('sha256').update(canonicalRuleSetSnapshot(snapshot), 'utf8').digest('hex');
}

function integerInRange(value: unknown, minimum: number, maximum: number, code: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < minimum || value > maximum) throw new Error(code);
  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}

function hasExactlyKeys(value: Record<string, unknown>, expected: ReadonlySet<string>): boolean {
  const actual = Object.keys(value);
  return actual.length === expected.size && actual.every((key) => expected.has(key));
}

function compareAscii(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}
