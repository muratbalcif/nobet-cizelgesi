import { Inject, Injectable } from '@nestjs/common';
import { exportDigest } from '../domain/published-export-policy';
import { PublishedRosterService } from './published-roster.service';
import { ActorContext } from '../../tenancy/application/actor-context';
import { RequestContext } from '../../../shared/http/request-context';
import {
  ScheduleExportAudit,
  ScheduleExportSnapshotQuery,
  ScheduleXlsxRenderer,
  SCHEDULE_EXPORT_AUDIT,
  SCHEDULE_EXPORT_SNAPSHOT_QUERY,
  SCHEDULE_XLSX_RENDERER,
} from './schedule-export.port';

@Injectable()
export class ScheduleXlsxExportService {
  constructor(
    @Inject(SCHEDULE_EXPORT_SNAPSHOT_QUERY) private readonly snapshotQuery: ScheduleExportSnapshotQuery,
    @Inject(SCHEDULE_XLSX_RENDERER) private readonly renderer: ScheduleXlsxRenderer,
    @Inject(SCHEDULE_EXPORT_AUDIT) private readonly audit: ScheduleExportAudit,
    private readonly published: PublishedRosterService,
  ) {}

  async export(actor: ActorContext, workspaceId: string, scheduleId: string, revisionId: string, request: RequestContext, publishedOnly = false): Promise<{ buffer: Buffer; filename: string }> {
    const snapshot = publishedOnly
      ? await this.published.assertPublished(workspaceId, scheduleId, revisionId)
      : await this.snapshotQuery.load(workspaceId, scheduleId, revisionId);
    const buffer = await this.renderer.render(snapshot);
    const digest = exportDigest(buffer);
    await this.audit.record({
      fileSha256: digest.sha256, fileBytes: digest.bytes, publishedOnly,
      actorId: actor.userId,
      workspaceId,
      scheduleId,
      revisionId,
      revisionVersion: snapshot.revisionVersion,
      format: 'xlsx',
      correlationId: request.correlationId,
      requestId: request.requestId,
    });
    return { buffer, filename: `nobet-cizelgesi-r${snapshot.revision.revisionNumber}.xlsx` };
  }
}
