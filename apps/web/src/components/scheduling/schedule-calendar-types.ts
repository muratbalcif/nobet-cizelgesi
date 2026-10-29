export type CalendarRevisionStatus = 'DRAFT' | 'GENERATING' | 'READY' | 'PUBLISHED' | 'ARCHIVED';
export type CalendarVerificationStatus = 'VERIFIED' | 'UNVERIFIED_EXTERNAL';
export type CalendarAssignmentSource = 'GENERATED' | 'MANUAL' | 'SWAP';

export interface ScheduleCalendarPersonnel {
  id: string;
  fullName: string;
  active: boolean;
}

export interface ScheduleCalendarHoliday {
  date: string;
  name: string;
}

export interface ScheduleCalendarSchedule {
  scheduleId: string;
  scheduleName: string;
  departmentId: string;
  departmentName: string;
  revisionId: string;
  revisionNumber: number;
  revisionStatus: CalendarRevisionStatus;
  revisionVersion: number;
}

export interface ScheduleCalendarAssignment {
  employeeId: string;
  fullName: string;
  profession: string;
  source: CalendarAssignmentSource;
  departmentName: string | null;
  skills: string[];
  verificationStatus: CalendarVerificationStatus;
}

export interface ScheduleCalendarItem {
  localDate: string;
  shiftId: string;
  scheduleId: string;
  scheduleName: string;
  departmentId: string;
  departmentName: string;
  revisionId: string;
  revisionNumber: number;
  revisionStatus: CalendarRevisionStatus;
  revisionVersion: number;
  startsAt: string;
  endsAt: string;
  shiftTypeId: string;
  shiftTypeName: string;
  shiftPeriod: 'DAY' | 'NIGHT' | null;
  requiredCount: number;
  assignments: ScheduleCalendarAssignment[];
  assignedCount: number;
  openCount: number;
  warningCodes: string[];
}

export interface ScheduleCalendarResponse {
  workspaceId: string;
  timezone: string;
  year: number;
  month: number;
  schedules: ScheduleCalendarSchedule[];
  personnel: ScheduleCalendarPersonnel[];
  holidays: ScheduleCalendarHoliday[];
  items: ScheduleCalendarItem[];
}

export function calendarMonthDates(year: number, month: number, timeZone: string): string[] {
  validateMonth(year, month);
  try { new Intl.DateTimeFormat('en', { timeZone }).format(new Date()); }
  catch { throw new Error('SCHEDULE_CALENDAR_TIMEZONE_INVALID'); }
  const first = new Date(Date.UTC(year, month - 1, 1));
  const mondayOffset = (first.getUTCDay() + 6) % 7;
  const start = Date.UTC(year, month - 1, 1 - mondayOffset);
  return Array.from({ length: 42 }, (_, index) => isoDate(new Date(start + index * 86_400_000)));
}

export function calendarWeekDates(date: string): string[] {
  const parsed = parseLocalDate(date);
  const mondayOffset = (parsed.getUTCDay() + 6) % 7;
  const start = Date.UTC(parsed.getUTCFullYear(), parsed.getUTCMonth(), parsed.getUTCDate() - mondayOffset);
  return Array.from({ length: 7 }, (_, index) => isoDate(new Date(start + index * 86_400_000)));
}

export function filterCalendarItems<T extends { assignments: readonly { employeeId: string }[]; shiftTypeId: string }>(
  items: readonly T[], employeeId: string | null, shiftTypeId: string | null,
): T[] {
  return items.filter((item) => (!shiftTypeId || item.shiftTypeId === shiftTypeId)
    && (!employeeId || item.assignments.some((assignment) => assignment.employeeId === employeeId)));
}

export function groupCalendarItemsByLocalDate<T extends Pick<ScheduleCalendarItem, 'localDate'>>(items: readonly T[]): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) groups.set(item.localDate, [...(groups.get(item.localDate) ?? []), item]);
  return groups;
}

export function revisionStatusLabel(status: CalendarRevisionStatus): string {
  return status === 'DRAFT' ? 'Taslak'
    : status === 'GENERATING' ? 'Oluşturuluyor'
      : status === 'READY' ? 'Hazır'
        : status === 'PUBLISHED' ? 'Yayımlandı' : 'Arşivlendi';
}

export function verificationStatusLabel(status: CalendarVerificationStatus): string {
  return status === 'UNVERIFIED_EXTERNAL' ? 'Doğrulanmamış dış görevlendirme' : 'Doğrulandı';
}

function validateMonth(year: number, month: number): void {
  if (!Number.isInteger(year) || year < 2000 || year > 2100 || !Number.isInteger(month) || month < 1 || month > 12) {
    throw new Error('SCHEDULE_CALENDAR_RANGE_INVALID');
  }
}

function parseLocalDate(value: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(value)) throw new Error('SCHEDULE_CALENDAR_DATE_INVALID');
  const date = new Date(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(date.getTime()) || isoDate(date) !== value) throw new Error('SCHEDULE_CALENDAR_DATE_INVALID');
  return date;
}

function isoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** Tolerate an older calendar API omitting schedules for an empty month.
 * Keep core fields strict: malformed month/item payloads should surface as errors.
 */
export function normalizeCalendarResponse(value: ScheduleCalendarResponse): ScheduleCalendarResponse {
  if (!value || !Array.isArray(value.items) || !Number.isInteger(value.year) ||
      !Number.isInteger(value.month) || typeof value.timezone !== 'string') {
    throw new Error('SCHEDULE_CALENDAR_RESPONSE_INVALID');
  }
  return {
    ...value,
    schedules: Array.isArray(value.schedules) ? value.schedules : [],
    holidays: Array.isArray(value.holidays) ? value.holidays : [],
    personnel: Array.isArray(value.personnel) ? value.personnel : [],
  };
}
