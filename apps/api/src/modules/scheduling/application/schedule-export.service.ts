import { BadRequestException, Inject, Injectable } from '@nestjs/common';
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
  ) {}

  async export(actor: ActorContext, workspaceId: string, scheduleId: string, revisionId: string, options: ScheduleExportOptions, request: RequestContext): Promise<{ buffer: Buffer; filename: string }> {
    if (!isPaper(options.paper) || !isLayout(options.layout)) throw new BadRequestException('SCHEDULE_EXPORT_OPTIONS_INVALID');
    const snapshot = await this.snapshotQuery.load(workspaceId, scheduleId, revisionId);
    const buffer = await this.renderer.render(snapshot, options);
    await this.audit.record({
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
