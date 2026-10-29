import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { exportDigest } from '../domain/published-export-policy';
import { PublishedRosterService } from './published-roster.service';
import { ActorContext } from '../../tenancy/application/actor-context';
import { RequestContext } from '../../../shared/http/request-context';
import {
  ScheduleExportAudit,
  ScheduleExportLayout,
  ScheduleExportOptions,
  ScheduleExportPaper,
  ScheduleExportSnapshotQuery,
  SchedulePdfRenderer,
  SCHEDULE_EXPORT_AUDIT,
  SCHEDULE_EXPORT_SNAPSHOT_QUERY,
  SCHEDULE_PDF_RENDERER,
} from './schedule-export.port';

@Injectable()
export class ScheduleExportService {
  constructor(
    @Inject(SCHEDULE_EXPORT_SNAPSHOT_QUERY) private readonly snapshotQuery: ScheduleExportSnapshotQuery,
    @Inject(SCHEDULE_PDF_RENDERER) private readonly renderer: SchedulePdfRenderer,
    @Inject(SCHEDULE_EXPORT_AUDIT) private readonly audit: ScheduleExportAudit,
    private readonly published: PublishedRosterService,
  ) {}

  async export(actor: ActorContext, workspaceId: string, scheduleId: string, revisionId: string, options: ScheduleExportOptions, request: RequestContext, publishedOnly = false): Promise<{ buffer: Buffer; filename: string }> {
    if (!isPaper(options.paper) || !isLayout(options.layout)) throw new BadRequestException('SCHEDULE_EXPORT_OPTIONS_INVALID');
    const snapshot = publishedOnly
      ? await this.published.assertPublished(workspaceId, scheduleId, revisionId)
      : await this.snapshotQuery.load(workspaceId, scheduleId, revisionId);
    const buffer = await this.renderer.render(snapshot, options);
    const digest = exportDigest(buffer);
    await this.audit.record({
      fileSha256: digest.sha256, fileBytes: digest.bytes, publishedOnly,
      actorId: actor.userId,
      workspaceId,
      scheduleId,
      revisionId,
      revisionVersion: snapshot.revisionVersion,
      format: 'pdf',
      paper: options.paper,
      layout: options.layout,
      correlationId: request.correlationId,
      requestId: request.requestId,
    });
    const safeName = `nobet-cizelgesi-r${snapshot.revision.revisionNumber}-${options.paper.toLowerCase()}-${options.layout}.pdf`;
    return { buffer, filename: safeName };
  }
}

function isPaper(value: string): value is ScheduleExportPaper { return value === 'A4' || value === 'A3'; }
function isLayout(value: string): value is ScheduleExportLayout { return value === 'detail' || value === 'matrix'; }
