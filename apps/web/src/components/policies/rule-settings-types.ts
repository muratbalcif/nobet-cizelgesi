export type RuleProfession = 'DOCTOR' | 'NURSE' | 'MIDWIFE' | 'TECHNICIAN' | 'OTHER';

export interface RequiredQualification {
  profession: RuleProfession;
  skillCode: string;
}

export interface RuleSetSnapshot {
  minimumRestMinutes: number;
  maximumWorkMinutesPerRolling7Days: number;
  maximumConsecutiveShiftDays: number;
  fairnessWeights: { weekend: number; night: number; holiday?: number; preference?: number };
  requiredQualifications: RequiredQualification[];
}

export interface RuleSetVersion {
  id: string;
  ruleSetId: string;
  organizationId: string;
  version: number;
  schemaVersion: number;
  checksum: string;
  snapshot: RuleSetSnapshot;
  createdBy: string;
  createdAt: string;
}

export interface RuleSettingsForm {
  minimumRestHours: string;
  maximumWorkHoursPerRolling7Days: string;
  maximumConsecutiveShiftDays: string;
  weekendWeight: string;
  nightWeight: string;
  holidayWeight: string;
  preferenceWeight: string;
  requiredQualifications: RequiredQualification[];
}

export const ruleSettingsDisclaimer = 'Dinlenme, çalışma ve ardışık gün sınırları çizelgede kesin koşul olarak uygulanır. Kurum ve çalışan statüsü profili seçilmediği için bu değerleri kurumunuzun onayladığı politikaya göre belirleyin; mevzuata uygunluk otomatik garanti edilmez. Yetkinlik ve birim etiketleri planlama koşuludur; belge ya da klinik yetkinlik doğrulaması değildir.';

export function emptyRuleSettingsForm(): RuleSettingsForm {
  return {
    minimumRestHours: '',
    maximumWorkHoursPerRolling7Days: '',
    maximumConsecutiveShiftDays: '',
    weekendWeight: '0',
    nightWeight: '0',
    holidayWeight: '0',
    preferenceWeight: '0',
    requiredQualifications: [],
  };
}

export function formatMinutesAsHours(minutes: number): string {
  return Number.isInteger(minutes) && minutes >= 0 ? String(minutes / 60) : '';
}

export function formFromSnapshot(snapshot: RuleSetSnapshot): RuleSettingsForm {
  return {
    minimumRestHours: formatMinutesAsHours(snapshot.minimumRestMinutes),
    maximumWorkHoursPerRolling7Days: formatMinutesAsHours(snapshot.maximumWorkMinutesPerRolling7Days),
    maximumConsecutiveShiftDays: String(snapshot.maximumConsecutiveShiftDays),
    weekendWeight: String(snapshot.fairnessWeights.weekend),
    nightWeight: String(snapshot.fairnessWeights.night),
    holidayWeight: String(snapshot.fairnessWeights.holiday ?? 0),
    preferenceWeight: String(snapshot.fairnessWeights.preference ?? 0),
    requiredQualifications: snapshot.requiredQualifications.map((item) => ({ ...item })),
  };
}

export function normalizeSkillCode(value: string): string | undefined {
  return normalizeSkillLabel(value);
}

export function parseRuleSettingsForm(form: RuleSettingsForm): RuleSetSnapshot | undefined {
  const minimumRestMinutes = hoursToMinutes(form.minimumRestHours, 0, 4320);
  const maximumWorkMinutesPerRolling7Days = hoursToMinutes(form.maximumWorkHoursPerRolling7Days, 60, 10080);
  const maximumConsecutiveShiftDays = parseInteger(form.maximumConsecutiveShiftDays, 1, 14);
  const weekend = parseInteger(form.weekendWeight, 0, 100);
  const night = parseInteger(form.nightWeight, 0, 100);
  const holiday = parseInteger(form.holidayWeight, 0, 100);
  const preference = parseInteger(form.preferenceWeight, 0, 100);
  if (minimumRestMinutes === undefined || maximumWorkMinutesPerRolling7Days === undefined
    || maximumConsecutiveShiftDays === undefined || weekend === undefined || night === undefined
    || holiday === undefined || preference === undefined) return undefined;

  const requiredQualifications: RequiredQualification[] = [];
  const keys = new Set<string>();
  for (const item of form.requiredQualifications) {
    const skillCode = normalizeSkillCode(item.skillCode);
    if (!skillCode || !['DOCTOR', 'NURSE', 'MIDWIFE', 'TECHNICIAN', 'OTHER'].includes(item.profession)) return undefined;
    const key = `${item.profession}:${skillCode}`;
    if (keys.has(key)) return undefined;
    keys.add(key);
    requiredQualifications.push({ profession: item.profession, skillCode });
  }
  requiredQualifications.sort((left, right) => compareAscii(left.profession, right.profession) || compareAscii(left.skillCode, right.skillCode));

  return {
    minimumRestMinutes,
    maximumWorkMinutesPerRolling7Days,
    maximumConsecutiveShiftDays,
    fairnessWeights: { weekend, night, holiday, preference },
    requiredQualifications,
  };
}

export function sortRuleSetVersions(versions: readonly RuleSetVersion[]): RuleSetVersion[] {
  return [...versions].sort((left, right) => right.version - left.version);
}

export function formatRuleVersionDate(value: string): string {
  const timestamp = new Date(value);
  if (!Number.isFinite(timestamp.getTime())) return 'Tarih bilgisi yok';
  return new Intl.DateTimeFormat('tr-TR', { dateStyle: 'medium', timeStyle: 'short' }).format(timestamp);
}

function hoursToMinutes(value: string, minimum: number, maximum: number): number | undefined {
  if (!value.trim()) return undefined;
  const hours = Number(value);
  const minutes = hours * 60;
  if (!Number.isFinite(minutes) || !Number.isInteger(minutes) || minutes < minimum || minutes > maximum) return undefined;
  return minutes;
}

function parseInteger(value: string, minimum: number, maximum: number): number | undefined {
  if (!/^-?\d+$/.test(value.trim())) return undefined;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= minimum && parsed <= maximum ? parsed : undefined;
}

function compareAscii(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}
import { normalizeSkillLabel } from '@/shared/skill-label';
