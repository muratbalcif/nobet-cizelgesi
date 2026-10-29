export interface CalendarRosterEntry {
  id: string;
  fullName: string;
  active: boolean;
}

export interface WorkforceCalendarDirectory {
  listActive(organizationId: string): Promise<CalendarRosterEntry[]>;
}

export const WORKFORCE_CALENDAR_DIRECTORY = 'WORKFORCE_CALENDAR_DIRECTORY';
