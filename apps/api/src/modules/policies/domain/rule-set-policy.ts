import { createHash } from 'node:crypto';
import { normalizeSkillLabel } from '../../../shared/domain/skill-label';

export type RuleProfession = 'DOCTOR' | 'NURSE' | 'MIDWIFE' | 'TECHNICIAN' | 'OTHER';
export type RuleSetSchemaVersion = 1 | 2;

export interface FairnessWeights {
  readonly weekend: number;
  readonly night: number;
  readonly holiday?: number;
  readonly preference?: number;
}

export interface RequiredQualification {
  readonly profession: RuleProfession;
  readonly skillCode: string;
}

export interface RuleSetSnapshot {
  readonly minimumRestMinutes: number;
  readonly maximumWorkMinutesPerRolling7Days: number;
  readonly maximumConsecutiveShiftDays: number;
  readonly fairnessWeights: FairnessWeights;
  readonly requiredQualifications: readonly RequiredQualification[];
}

const professions = new Set<RuleProfession>(['DOCTOR', 'NURSE', 'MIDWIFE', 'TECHNICIAN', 'OTHER']);
const snapshotFields = new Set(['minimumRestMinutes', 'maximumWorkMinutesPerRolling7Days', 'maximumConsecutiveShiftDays', 'fairnessWeights', 'requiredQualifications']);
const fairnessFieldsV1 = new Set(['weekend', 'night']);
const fairnessFieldsV2 = new Set(['weekend', 'night', 'holiday', 'preference']);
const qualificationFields = new Set(['profession', 'skillCode']);

export function validateRuleSetSnapshot(input: unknown, requestedVersion?: RuleSetSchemaVersion): RuleSetSnapshot {
  if (!isRecord(input) || !hasExactlyKeys(input, snapshotFields)) throw new Error('RULE_SET_FIELDS_INVALID');
  const schemaVersion = requestedVersion ?? (isRecord(input.fairnessWeights) && hasExactlyKeys(input.fairnessWeights, fairnessFieldsV2) ? 2 : 1);

  const minimumRestMinutes = integerInRange(input.minimumRestMinutes, 0, 4320, 'RULE_SET_MINIMUM_REST_INVALID');
  const maximumWorkMinutesPerRolling7Days = integerInRange(input.maximumWorkMinutesPerRolling7Days, 60, 10080, 'RULE_SET_MAXIMUM_WORK_INVALID');
  const maximumConsecutiveShiftDays = integerInRange(input.maximumConsecutiveShiftDays, 1, 14, 'RULE_SET_CONSECUTIVE_SHIFTS_INVALID');

  const expectedFairnessFields = schemaVersion === 1 ? fairnessFieldsV1 : fairnessFieldsV2;
  if (!isRecord(input.fairnessWeights) || !hasExactlyKeys(input.fairnessWeights, expectedFairnessFields)) {
    throw new Error('RULE_SET_FAIRNESS_FIELDS_INVALID');
  }
  const mutableFairnessWeights: { weekend: number; night: number; holiday?: number; preference?: number } = {
    weekend: integerInRange(input.fairnessWeights.weekend, 0, 100, 'RULE_SET_FAIRNESS_WEIGHT_INVALID'),
    night: integerInRange(input.fairnessWeights.night, 0, 100, 'RULE_SET_FAIRNESS_WEIGHT_INVALID'),
  };
  if (schemaVersion === 2) {
    mutableFairnessWeights.holiday = integerInRange(input.fairnessWeights.holiday, 0, 100, 'RULE_SET_FAIRNESS_WEIGHT_INVALID');
    mutableFairnessWeights.preference = integerInRange(input.fairnessWeights.preference, 0, 100, 'RULE_SET_FAIRNESS_WEIGHT_INVALID');
  }
  const fairnessWeights = Object.freeze(mutableFairnessWeights);

  if (!Array.isArray(input.requiredQualifications)) throw new Error('RULE_SET_QUALIFICATIONS_INVALID');
  const requiredQualifications = input.requiredQualifications.map((value): RequiredQualification => {
    if (!isRecord(value) || !hasExactlyKeys(value, qualificationFields)) throw new Error('RULE_SET_QUALIFICATION_FIELDS_INVALID');
    if (typeof value.profession !== 'string' || !professions.has(value.profession as RuleProfession)) throw new Error('RULE_SET_PROFESSION_INVALID');
    if (typeof value.skillCode !== 'string') throw new Error('RULE_SET_SKILL_CODE_INVALID');
    let skillCode: string;
    try { skillCode = normalizeSkillLabel(value.skillCode); }
    catch { throw new Error('RULE_SET_SKILL_CODE_INVALID'); }
    return { profession: value.profession as RuleProfession, skillCode };
  });

  requiredQualifications.sort((left, right) => compareAscii(left.profession, right.profession) || compareAscii(left.skillCode, right.skillCode));
  for (let index = 1; index < requiredQualifications.length; index += 1) {
    const previous = requiredQualifications[index - 1]!;
    const current = requiredQualifications[index]!;
    if (previous.profession === current.profession && previous.skillCode === current.skillCode) throw new Error('RULE_SET_QUALIFICATION_DUPLICATE');
  }

  const normalized: RuleSetSnapshot = {
    minimumRestMinutes,
    maximumWorkMinutesPerRolling7Days,
    maximumConsecutiveShiftDays,
    fairnessWeights,
    requiredQualifications: Object.freeze(requiredQualifications.map((item) => Object.freeze(item))),
  };
  return Object.freeze(normalized);
}

export function canonicalRuleSetSnapshot(snapshot: RuleSetSnapshot, schemaVersion?: RuleSetSchemaVersion): string {
  const normalized = validateRuleSetSnapshot(snapshot, schemaVersion);
  const fairnessWeights = normalized.fairnessWeights;
  const canonical: Record<string, unknown> = {
    minimumRestMinutes: normalized.minimumRestMinutes,
    maximumWorkMinutesPerRolling7Days: normalized.maximumWorkMinutesPerRolling7Days,
    maximumConsecutiveShiftDays: normalized.maximumConsecutiveShiftDays,
    fairnessWeights: schemaVersion === 1 || (schemaVersion === undefined && fairnessWeights.holiday === undefined)
      ? { weekend: fairnessWeights.weekend, night: fairnessWeights.night }
      : { weekend: fairnessWeights.weekend, night: fairnessWeights.night, holiday: fairnessWeights.holiday, preference: fairnessWeights.preference },
    requiredQualifications: normalized.requiredQualifications,
  };
  return JSON.stringify(canonical);
}

export function checksumRuleSetSnapshot(snapshot: RuleSetSnapshot, schemaVersion?: RuleSetSchemaVersion): string {
  return createHash('sha256').update(canonicalRuleSetSnapshot(snapshot, schemaVersion), 'utf8').digest('hex');
}

export interface RuleSetVersionForVerification {
  readonly schemaVersion: number;
  readonly checksum: string;
  readonly snapshot: unknown;
}

export function verifyRuleSetVersion<T extends RuleSetVersionForVerification>(record: T): T & { readonly snapshot: RuleSetSnapshot } {
  try {
    if (record.schemaVersion !== 1 && record.schemaVersion !== 2) throw new Error('RULE_SET_SCHEMA_VERSION_INVALID');
    const snapshot = validateRuleSetSnapshot(record.snapshot, record.schemaVersion);
    if (!/^[a-f0-9]{64}$/u.test(record.checksum) || checksumRuleSetSnapshot(snapshot, record.schemaVersion) !== record.checksum) {
      throw new Error('RULE_SET_CHECKSUM_MISMATCH');
    }
    return Object.freeze({ ...record, snapshot });
  } catch {
    throw new Error('RULE_SET_CHECKSUM_INVALID');
  }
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
