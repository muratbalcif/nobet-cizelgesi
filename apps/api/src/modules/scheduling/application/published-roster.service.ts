import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../../shared/database/prisma.service';
import { requireCurrentPublishedExport } from '../domain/published-export-policy';
import { ScheduleExportSnapshotQuery, SCHEDULE_EXPORT_SNAPSHOT_QUERY } from './schedule-export.port';

@Injectable()
export class PublishedRosterService {
  constructor(
    private readonly db: PrismaService,
    @Inject(SCHEDULE_EXPORT_SNAPSHOT_QUERY) private readonly snapshots: ScheduleExportSnapshotQuery,
  ) {}

  async assertPublished(workspaceId: string, scheduleId: string, revisionId: string) {
    const schedule = await this.db.schedule.findFirst({
      where: { organizationId: workspaceId, id: scheduleId },
      select: { currentPublishedRevisionId: true },
    });
    if (!schedule) throw new NotFoundException('PUBLISHED_SCHEDULE_NOT_FOUND');
    const snapshot = await this.snapshots.load(workspaceId, scheduleId, revisionId);
    requireCurrentPublishedExport(snapshot, schedule.currentPublishedRevisionId);
    return snapshot;
  }

  async summary(workspaceId: string, scheduleId: string, revisionId: string) {
    const snapshot = await this.assertPublished(workspaceId, scheduleId, revisionId);
    return {
      workspaceId, scheduleId, revisionId, revisionNumber: snapshot.revision.revisionNumber,
      publishedAt: snapshot.revision.publishedAt,
      timezone: snapshot.workspace.timezone,
      shifts: snapshot.shifts.map(s => ({
        id: s.id, localDate: s.localDate, startsAt: s.startsAt, endsAt: s.endsAt,
        shiftName: s.shiftName, requiredCount: s.requiredCount,
        assignments: s.assignments.map(a => ({ employeeId: a.employeeId, fullName: a.fullName, profession: a.profession })),
        warningCodes: s.warningCodes,
      })),
      temporaryStaffing: snapshot.temporaryStaffing.map(t => ({
        ...t, verificationStatus: 'UNVERIFIED' as const,
      })),
      notice: 'Application publication is not institutional administrative approval.',
    };
  }
}
