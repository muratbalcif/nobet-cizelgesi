import { Controller, Get, Param, ParseUUIDPipe, Query, Req, Res } from '@nestjs/common';
import { ActorContext } from '../../tenancy/application/actor-context';
import { CurrentActor, WorkspacePermission } from '../../tenancy/presentation/access.decorators';
import { RequestContext } from '../../../shared/http/request-context';
import { ScheduleExportService } from '../application/schedule-export.service';
import { ScheduleExportQueryDto } from './schedule-export.dto';

interface PdfResponse {
  setHeader(name: string, value: string): void;
  send(body: Buffer): void;
}

@Controller('workspaces/:workspaceId/schedules/:scheduleId/revisions/:revisionId')
export class ScheduleExportController {
  constructor(private readonly exports: ScheduleExportService) {}

  @Get('pdf')
  @WorkspacePermission('schedule:export')
  async exportPdf(
    @CurrentActor() actor: ActorContext,
    @Param('workspaceId') workspaceId: string,
    @Param('scheduleId', ParseUUIDPipe) scheduleId: string,
    @Param('revisionId', ParseUUIDPipe) revisionId: string,
    @Query() query: ScheduleExportQueryDto,
    @Req() request: RequestContext,
    @Res() response: PdfResponse,
  ): Promise<void> {
    const result = await this.exports.export(actor, workspaceId, scheduleId, revisionId, query, request);
    response.setHeader('Content-Type', 'application/pdf');
    response.setHeader('Content-Disposition', `attachment; filename="${result.filename}"`);
    response.setHeader('Cache-Control', 'private, no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.send(result.buffer);
  }
}
