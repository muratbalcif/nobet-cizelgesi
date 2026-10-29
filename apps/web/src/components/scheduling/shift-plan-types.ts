export type ShiftPeriod = 'DAY' | 'NIGHT';
export type NeedDayType = 'WEEKDAY' | 'WEEKEND' | 'HOLIDAY';
export type Profession = 'DOCTOR' | 'NURSE' | 'MIDWIFE' | 'TECHNICIAN' | 'OTHER';

export interface ShiftType {
  id: string;
  code: string;
  name: string;
  startMinute: number;
  durationMinutes: number;
  period: ShiftPeriod | null;
  active: boolean;
}

export interface ShiftNeedRule {
  id: string;
  shiftTypeId: string;
  dayType: NeedDayType;
  weekday: number | null;
  requiredCount: number;
  profession: Profession;
  requiredSkillCode: string | null;
  active: boolean;
  shiftType: ShiftType;
}

export interface WorkspaceHoliday {
  id: string;
  date: string;
  name: string;
  active: boolean;
}

export interface DailyNeed {
  localDate: string;
  timezone: string;
  isHoliday: boolean;
  ruleId: string;
  shiftType: ShiftType;
  requiredCount: number;
  profession: Profession;
  requiredSkillCode: string | null;
  dayType: NeedDayType;
}

export interface DailyNeedsResponse {
  from: string;
  to: string;
  timezone: string;
  items: DailyNeed[];
}

export function monthRange(year: number, month: number): { from: string; to: string } {
  return { from: dateString(new Date(Date.UTC(year, month, 1))), to: dateString(new Date(Date.UTC(year, month + 1, 0))) };
}

export function calendarDates(year: number, month: number): string[] {
  const first = new Date(Date.UTC(year, month, 1));
  const mondayOffset = (first.getUTCDay() + 6) % 7;
  const start = Date.UTC(year, month, 1 - mondayOffset);
  return Array.from({ length: 42 }, (_, index) => dateString(new Date(start + index * 24 * 60 * 60 * 1000)));
}

export function minuteLabel(value: number): string {
  return `${String(Math.floor(value / 60)).padStart(2, '0')}:${String(value % 60).padStart(2, '0')}`;
}

export function durationLabel(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return remainder ? `${hours} saat ${remainder} dk` : `${hours} saat`;
}

export function dayTypeLabel(value: NeedDayType): string {
  return value === 'WEEKDAY' ? 'Hafta içi' : value === 'WEEKEND' ? 'Hafta sonu' : 'Tatil';
}

export function professionLabel(value: Profession): string {
  return value === 'DOCTOR' ? 'Doktor' : value === 'NURSE' ? 'Hemşire' : value === 'MIDWIFE' ? 'Ebe' : value === 'TECHNICIAN' ? 'Teknisyen' : 'Diğer';
}

export function periodLabel(value: ShiftPeriod | null): string {
  return value === 'DAY' ? 'Gündüz' : value === 'NIGHT' ? 'Gece' : 'Sınıflandırılmamış';
}

export function groupNeedsByDate<T extends { localDate: string }>(items: readonly T[]): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) groups.set(item.localDate, [...(groups.get(item.localDate) ?? []), item]);
  return groups;
}

function dateString(value: Date): string {
  return value.toISOString().slice(0, 10);
}
