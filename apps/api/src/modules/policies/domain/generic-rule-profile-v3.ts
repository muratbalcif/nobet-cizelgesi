import { createHash } from 'node:crypto';

export interface GenericRuleProfileV3 {
  readonly schemaVersion: 3;
  readonly minimumRestMinutes: number;
  readonly maximumWorkMinutesPerRolling7Days: number;
  readonly maximumConsecutiveShiftDays: number;
  readonly fairnessWeights: Readonly<{ night: number; weekend: number; holiday: number; preference: number }>;
  readonly requiredQualifications: readonly Readonly<{ jobCategoryCode: string; skillCode: string }>[];
}

const fields = ['schemaVersion','minimumRestMinutes','maximumWorkMinutesPerRolling7Days','maximumConsecutiveShiftDays','fairnessWeights','requiredQualifications'];
const fairness = ['night','weekend','holiday','preference'];
const hasExactKeys = (value: Record<string,unknown>, keys: readonly string[]) =>
  Object.keys(value).length === keys.length && Object.keys(value).every(key => keys.includes(key));
function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
    && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}
function integer(value: unknown, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) throw Error('RULE_PROFILE_RANGE_INVALID');
  return value;
}
const ascii = (a: string,b: string) => a < b ? -1 : a > b ? 1 : 0;

export function validateGenericRuleProfileV3(input: unknown): GenericRuleProfileV3 {
  if (!record(input) || !hasExactKeys(input,fields) || input.schemaVersion !== 3) throw Error('RULE_PROFILE_FIELDS_INVALID');
  if (!record(input.fairnessWeights) || !hasExactKeys(input.fairnessWeights,fairness)) throw Error('RULE_PROFILE_FAIRNESS_INVALID');
  if (!Array.isArray(input.requiredQualifications) || input.requiredQualifications.length > 100) throw Error('RULE_PROFILE_QUALIFICATIONS_INVALID');
  const requiredQualifications = input.requiredQualifications.map((item: unknown) => {
    if (!record(item) || !hasExactKeys(item,['jobCategoryCode','skillCode'])) throw Error('RULE_PROFILE_QUALIFICATION_FIELDS_INVALID');
    if (typeof item.jobCategoryCode !== 'string' || !/^[A-Z][A-Z0-9_]{1,63}$/.test(item.jobCategoryCode)) throw Error('RULE_PROFILE_CATEGORY_INVALID');
    if (typeof item.skillCode !== 'string' || !/^[A-Z0-9][A-Z0-9_ -]{0,63}$/.test(item.skillCode)) throw Error('RULE_PROFILE_SKILL_INVALID');
    return Object.freeze({ jobCategoryCode:item.jobCategoryCode, skillCode:item.skillCode });
  }).sort((a,b)=>ascii(a.jobCategoryCode,b.jobCategoryCode)||ascii(a.skillCode,b.skillCode));
  for(let i=1;i<requiredQualifications.length;i++) {
    const a=requiredQualifications[i-1]!,b=requiredQualifications[i]!;
    if(a.jobCategoryCode===b.jobCategoryCode && a.skillCode===b.skillCode) throw Error('RULE_PROFILE_QUALIFICATION_DUPLICATE');
  }
  return Object.freeze({
    schemaVersion:3,
    minimumRestMinutes:integer(input.minimumRestMinutes,0,4320),
    maximumWorkMinutesPerRolling7Days:integer(input.maximumWorkMinutesPerRolling7Days,60,10080),
    maximumConsecutiveShiftDays:integer(input.maximumConsecutiveShiftDays,1,14),
    fairnessWeights:Object.freeze({
      night:integer(input.fairnessWeights.night,0,100),
      weekend:integer(input.fairnessWeights.weekend,0,100),
      holiday:integer(input.fairnessWeights.holiday,0,100),
      preference:integer(input.fairnessWeights.preference,0,100),
    }),
    requiredQualifications:Object.freeze(requiredQualifications),
  });
}
export function canonicalGenericRuleProfileV3(input: unknown): string {
  const p=validateGenericRuleProfileV3(input);
  return JSON.stringify({
    schemaVersion:p.schemaVersion,
    minimumRestMinutes:p.minimumRestMinutes,
    maximumWorkMinutesPerRolling7Days:p.maximumWorkMinutesPerRolling7Days,
    maximumConsecutiveShiftDays:p.maximumConsecutiveShiftDays,
    fairnessWeights:{ night:p.fairnessWeights.night, weekend:p.fairnessWeights.weekend, holiday:p.fairnessWeights.holiday, preference:p.fairnessWeights.preference },
    requiredQualifications:p.requiredQualifications,
  });
}
export function checksumGenericRuleProfileV3(input: unknown): string {
  return createHash('sha256').update(canonicalGenericRuleProfileV3(input),'utf8').digest('hex');
}
export function verifyGenericRuleProfileV3(row: { schemaVersion:number; checksum:string; snapshot:unknown }) {
  if(row.schemaVersion!==3 || !/^[a-f0-9]{64}$/.test(row.checksum) || checksumGenericRuleProfileV3(row.snapshot)!==row.checksum)
    throw Error('RULE_PROFILE_CHECKSUM_INVALID');
  return validateGenericRuleProfileV3(row.snapshot);
}
