import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../shared/database/prisma.service';
import { CalendarRosterEntry, WorkforceCalendarDirectory } from '../application/workforce-calendar-directory.port';

@Injectable()
export class PrismaWorkforceCalendarDirectory implements WorkforceCalendarDirectory {
  constructor(private readonly db: PrismaService) {}

  listActive(organizationId: string): Promise<CalendarRosterEntry[]> {
    return this.db.employee.findMany({
      where: { organizationId, active: true },
      select: { id: true, fullName: true, active: true },
      orderBy: [{ fullName: 'asc' }, { id: 'asc' }],
    });
  }
}
