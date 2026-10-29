import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../shared/database/prisma.service';
import { monthSearchWindow, localCalendarDate, solverProjectionVersionMatches, verifiedSolverAssignments } from '../domain/schedule-calendar';
import { ScheduleCalendarQuery, ScheduleCalendarSchedule } from '../application/schedule-calendar-query.port';

const unverifiedExternalWarning = 'UNVERIFIED_EXTERNAL';

@Injectable()
export class PrismaScheduleCalendarQuery implements ScheduleCalendarQuery {
  constructor(private readonly db: PrismaService) {}

  async readMonth(organizationId: string, year: number, month: number) {
    const workspace = await this.db.organization.findUniqueOrThrow({ where: { id: organizationId }, select: { timezone: true } });
    const { from, until } = monthSearchWindow(year, month);
    const monthStart = new Date(Date.UTC(year, month - 1, 1));
    const monthEnd = new Date(Date.UTC(year, month, 1));
    const [schedules, holidayRows] = await Promise.all([
      this.db.schedule.findMany({
        where: { organizationId, revisions: { some: { startDate: { lt: until }, endDate: { gte: from } } } },
        select: {
          id: true,
          name: true,
          departmentId: true,
          department: { select: { name: true } },
          revisions: {
            where: { organizationId },
            orderBy: { revisionNumber: 'desc' },
            take: 1,
            select: {
              id: true,
              revisionNumber: true,
              status: true,
              version: true,
              startDate: true,
              endDate: true,
              rulesetVersionId: true,
              shifts: {
                where: { startsAt: { gte: from, lt: until } },
                orderBy: { startsAt: 'asc' },
                select: {
                  id: true,
                  startsAt: true,
                  endsAt: true,
                  requiredCount: true,
                  shiftType: { select: { id: true, name: true, period: true } },
                  assignments: { select: { employeeId: true, source: true, employee: { select: { fullName: true, profession: true, department: { select: { name: true } }, skills: { select: { code: true } } } } } },
                },
              },
              generationJobs: { orderBy: { createdAt: 'desc' }, take: 1, select: { jobId: true, organizationId: true, scheduleId: true, revisionId: true, snapshotHash: true, status: true, sourceRevisionVersion: true, result: true } },
            },
          },
        },
        orderBy: [{ department: { name: 'asc' } }, { name: 'asc' }],
      }),
      this.db.workspaceHoliday.findMany({
        where: { organizationId, active: true, date: { gte: monthStart, lt: monthEnd } },
        select: { date: true, name: true },
        orderBy: { date: 'asc' },
      }),
    ]);

    const items: Record<string, unknown>[] = [];
    const scheduleRows: ScheduleCalendarSchedule[] = [];
    for (const schedule of schedules) {
      const revision = schedule.revisions[0];
      if (!revision || !dateRangesOverlap(revision.startDate, revision.endDate, year, month)) continue;
      scheduleRows.push({
        scheduleId: schedule.id,
        scheduleName: schedule.name,
        departmentId: schedule.departmentId,
        departmentName: schedule.department.name,
        revisionId: revision.id,
        revisionNumber: revision.revisionNumber,
        revisionStatus: revision.status,
        revisionVersion: revision.version,
        rulesetVersionId: revision.rulesetVersionId,
      });
      const latestJob = revision.generationJobs[0];
      const solver = latestJob?.status === 'COMPLETED'
        && solverProjectionVersionMatches(latestJob.sourceRevisionVersion, revision.version, revision.status)
        && revision.rulesetVersionId
        ? verifiedSolverAssignments(latestJob.result, {
          jobId: latestJob.jobId,
          tenantId: organizationId,
          scheduleId: schedule.id,
          revisionId: revision.id,
          snapshotHash: latestJob.snapshotHash,
          rulesetVersionId: revision.rulesetVersionId,
        })
        : undefined;
      const employees = solver ? await this.db.employee.findMany({
        where: { organizationId, id: { in: [...new Set(solver.assignments.map(({ employeeId }) => employeeId))] } },
        select: { id: true, fullName: true, profession: true, department: { select: { name: true } }, skills: { select: { code: true } } },
      }) : [];
      const employeesById = new Map(employees.map((employee) => [employee.id, employee]));

      for (const shift of revision.shifts) {
        const localDate = localCalendarDate(shift.startsAt, workspace.timezone);
        if (!localDate.startsWith(`${year}-${String(month).padStart(2, '0')}-`)) continue;
        const warningCodes: string[] = [];
        const persistedAssignments = shift.assignments.map((assignment) => ({
          employeeId: assignment.employeeId,
          fullName: assignment.employee.fullName,
          profession: assignment.employee.profession,
          source: assignment.source,
          departmentName: assignment.employee.department?.name ?? null,
          skills: assignment.employee.skills.map(({ code }) => code),
          verificationStatus: 'VERIFIED',
        }));
        const generated = solver ? solver.assignments
          .filter((assignment) => assignment.shiftId === shift.id)
          .flatMap((assignment) => {
            const employee = employeesById.get(assignment.employeeId);
            if (!employee) {
              warningCodes.push(unverifiedExternalWarning);
              return [];
            }
            return [{ employeeId: employee.id, fullName: employee.fullName, profession: employee.profession, source: 'GENERATED', departmentName: employee.department?.name ?? null, skills: employee.skills.map(({ code }) => code), verificationStatus: 'VERIFIED' }];
          }) : undefined;
        if (solver?.warningCodes.includes('CROSS_UNIT_TEMPORARY_STAFFING_UNVERIFIED')) warningCodes.push(unverifiedExternalWarning);
        const assignments = generated ?? persistedAssignments;
        const assignedCount = assignments.length;
        items.push({
          localDate,
          shiftId: shift.id,
          scheduleId: schedule.id,
          scheduleName: schedule.name,
          departmentId: schedule.departmentId,
          departmentName: schedule.department.name,
          revisionId: revision.id,
          revisionNumber: revision.revisionNumber,
          revisionStatus: revision.status,
          revisionVersion: revision.version,
          startsAt: shift.startsAt.toISOString(),
          endsAt: shift.endsAt.toISOString(),
          shiftTypeId: shift.shiftType.id,
          shiftTypeName: shift.shiftType.name,
          shiftPeriod: shift.shiftType.period,
          requiredCount: shift.requiredCount,
          assignments,
          assignedCount,
          openCount: Math.max(0, shift.requiredCount - assignedCount),
          warningCodes: [...new Set(warningCodes)],
        });
      }
    }
    return {
      workspaceId: organizationId,
      timezone: workspace.timezone,
      year,
      month,
      schedules: scheduleRows,
      items,
      holidays: holidayRows.map(({ date, name }) => ({ date: date.toISOString().slice(0, 10), name })),
    };
  }
}

function dateRangesOverlap(start: Date, end: Date, year: number, month: number): boolean {
  // Prisma maps PostgreSQL @db.Date columns to UTC midnight; preserve their date-only meaning.
  const monthKey = `${year}-${String(month).padStart(2, '0')}`;
  const startKey = start.toISOString().slice(0, 7);
  const endKey = end.toISOString().slice(0, 7);
  return startKey <= monthKey && endKey >= monthKey;
}
