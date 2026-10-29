export interface CalendarHolidayEntry {
  date: string;
  name: string;
}

export interface ScheduleCalendarProjection {
  workspaceId: string;
  timezone: string;
  year: number;
  month: number;
  items: unknown[];
  holidays: CalendarHolidayEntry[];
}

export interface ScheduleCalendarQuery {
  readMonth(organizationId: string, year: number, month: number): Promise<ScheduleCalendarProjection>;
}

export const SCHEDULE_CALENDAR_QUERY = 'SCHEDULE_CALENDAR_QUERY';
