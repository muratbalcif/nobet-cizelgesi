export interface CalendarHolidayEntry {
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
  revisionStatus: string;
  revisionVersion: number;
  rulesetVersionId: string | null;
}

export interface ScheduleCalendarProjection {
  workspaceId: string;
  timezone: string;
  year: number;
  month: number;
  schedules: ScheduleCalendarSchedule[];
  items: unknown[];
  holidays: CalendarHolidayEntry[];
}

export interface ScheduleCalendarQuery {
  readMonth(organizationId: string, year: number, month: number): Promise<ScheduleCalendarProjection>;
}

export const SCHEDULE_CALENDAR_QUERY = 'SCHEDULE_CALENDAR_QUERY';
