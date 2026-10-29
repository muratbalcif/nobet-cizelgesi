import {
  ScheduleCalendarHoliday,
  ScheduleCalendarItem,
  ScheduleCalendarPersonnel,
} from './schedule-calendar-types';

export interface CalendarDayMarkers {
  weekend: boolean;
  holidayName: string | null;
  labels: string[];
}

export interface PersonnelMatrixRow {
  personnel: ScheduleCalendarPersonnel;
  dutyCount: number;
  shiftsByDate: Record<string, ScheduleCalendarItem[]>;
}

export function calendarDayMarkers(date: string, holidays: readonly ScheduleCalendarHoliday[]): CalendarDayMarkers {
  const parsed = parseCalendarDate(date);
  const weekend = parsed.getUTCDay() === 0 || parsed.getUTCDay() === 6;
  const holidayName = holidays.find((holiday) => holiday.date === date)?.name ?? null;
  return {
    weekend,
    holidayName,
    labels: [
      ...(weekend ? ['Hafta sonu'] : []),
      ...(holidayName ? [`Tatil: ${holidayName}`] : []),
    ],
  };
}

export function buildPersonnelMatrixRows(
  personnel: readonly ScheduleCalendarPersonnel[],
  dates: readonly string[],
  items: readonly ScheduleCalendarItem[],
  countItems: readonly ScheduleCalendarItem[] = items,
): PersonnelMatrixRow[] {
  return personnel.map((person) => {
    const shiftsByDate = Object.fromEntries(dates.map((date) => [date, items.filter((item) =>
      item.localDate === date && item.assignments.some((assignment) => assignment.employeeId === person.id))]));
    return {
      personnel: person,
      dutyCount: countItems.filter((item) => dates.includes(item.localDate)
        && item.assignments.some((assignment) => assignment.employeeId === person.id)).length,
      shiftsByDate,
    };
  });
}

export function shiftPeriodLabel(period: ScheduleCalendarItem['shiftPeriod']): string | null {
  return period === 'NIGHT' ? 'Gece vardiyası' : period === 'DAY' ? 'Gündüz vardiyası' : null;
}

export function unverifiedWarningLabel(code: string): string | null {
  return code === 'UNVERIFIED_EXTERNAL' ? 'Doğrulanmamış dış görevlendirme' : null;
}

function parseCalendarDate(value: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(value)) throw new Error('SCHEDULE_CALENDAR_DATE_INVALID');
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    throw new Error('SCHEDULE_CALENDAR_DATE_INVALID');
  }
  return parsed;
}
