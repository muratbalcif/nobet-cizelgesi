import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../shared/database/prisma.service';
import { requireCurrentPublishedExport } from './published-export-policy';
import { ScheduleExportSnapshotQuery, SCHEDULE_EXPORT_SNAPSHOT_QUERY } from './schedule-export.port';

@Injectable()
export class PublishedRosterService {
  constructor(
    private readonly db: PrismaService,
    @Inject(SCHEDULE_EXPORT_SNAPSHOT_QUERY) private readonly snapshots: ScheduleExportSnapshotQuery,
  ) {}

  async assertPublished(workspaceId: string, scheduleId: string, revisionId: string) {
    // Same advisory lock key/order as PrismaScheduleRevisionPersistence.lockSchedule.
    // Shared readers coexist; publishing waits for the snapshot transaction, while
    // this reader waits for any in-flight publication to commit or roll back.
    return this.db.$transaction(async (tx) => {
      const lockKey = `${workspaceId}:${scheduleId}`;
      await tx.$queryRaw(Prisma.sql`SELECT pg_advisory_xact_lock_shared(hashtextextended(${lockKey}, 0)) IS NULL AS locked`);
      const schedule = await tx.schedule.findFirst({
        where: { organizationId: workspaceId, id: scheduleId },
        select: { currentPublishedRevisionId: true },
      });
      if (!schedule || schedule.currentPublishedRevisionId !== revisionId) {
        throw new NotFoundException('PUBLISHED_SCHEDULE_NOT_FOUND');
      }
      const snapshot = await this.snapshots.load(workspaceId, scheduleId, revisionId, tx);
      requireCurrentPublishedExport(snapshot, schedule.currentPublishedRevisionId);
      return snapshot;
    }, { maxWait: 10_000, timeout: 20_000, isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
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
