import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { ScheduleCalendarQuery, SCHEDULE_CALENDAR_QUERY } from './schedule-calendar-query.port';
import { WorkforceCalendarDirectory, WORKFORCE_CALENDAR_DIRECTORY } from '../../workforce/application/workforce-calendar-directory.port';

@Injectable()
export class ScheduleCalendarService {
  constructor(
    @Inject(SCHEDULE_CALENDAR_QUERY) private readonly query: ScheduleCalendarQuery,
    @Inject(WORKFORCE_CALENDAR_DIRECTORY) private readonly workforceDirectory: WorkforceCalendarDirectory,
  ) {}

  async readMonth(organizationId: string, year: number, month: number) {
    if (!Number.isInteger(year) || year < 2000 || year > 2100 || !Number.isInteger(month) || month < 1 || month > 12) {
      throw new BadRequestException('SCHEDULE_CALENDAR_RANGE_INVALID');
    }
    const [calendar, personnel] = await Promise.all([
      this.query.readMonth(organizationId, year, month),
      this.workforceDirectory.listActive(organizationId),
    ]);
    return { ...calendar, personnel };
  }
}
