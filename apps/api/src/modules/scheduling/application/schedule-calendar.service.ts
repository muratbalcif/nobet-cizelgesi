import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { ScheduleCalendarQuery, SCHEDULE_CALENDAR_QUERY } from './schedule-calendar-query.port';

@Injectable()
export class ScheduleCalendarService {
  constructor(@Inject(SCHEDULE_CALENDAR_QUERY) private readonly query: ScheduleCalendarQuery) {}

  readMonth(organizationId: string, year: number, month: number) {
    if (!Number.isInteger(year) || year < 2000 || year > 2100 || !Number.isInteger(month) || month < 1 || month > 12) {
      throw new BadRequestException('SCHEDULE_CALENDAR_RANGE_INVALID');
    }
    return this.query.readMonth(organizationId, year, month);
  }
}
