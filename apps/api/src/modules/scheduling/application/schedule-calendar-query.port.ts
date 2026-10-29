export interface ScheduleCalendarQuery {
  readMonth(organizationId: string, year: number, month: number): Promise<Record<string, unknown>>;
}

export const SCHEDULE_CALENDAR_QUERY = 'SCHEDULE_CALENDAR_QUERY';
