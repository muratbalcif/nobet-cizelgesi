import { Controller, Get, Param, ParseUUIDPipe, Query, Req, Res } from '@nestjs/common';
import { ActorContext } from '../../tenancy/application/actor-context';
import { CurrentActor, WorkspacePermission } from '../../tenancy/presentation/access.decorators';
import { RequestContext } from '../../../shared/http/request-context';
import { PublishedRosterService } from '../application/published-roster.service';
import { ScheduleExportService } from '../application/schedule-export.service';
import { ScheduleXlsxExportService } from '../application/schedule-xlsx-export.service';
import { ScheduleExportQueryDto } from './schedule-export.dto';

interface PdfResponse {
  setHeader(name: string, value: string): void;
  send(body: Buffer): void;
}
interface XlsxResponse {
  setHeader(name: string, value: string): void;
  send(body: Buffer): void;
}

@Controller('workspaces/:workspaceId/schedules/:scheduleId/revisions/:revisionId')
export class ScheduleExportController {
  constructor(private readonly exports: ScheduleExportService, private readonly xlsxExports: ScheduleXlsxExportService,
    private readonly published: PublishedRosterService) {}


  /** No signed or publicly accessible URL: each request requires a live bearer session and workspace RBAC. */
  @Get('published')
  @WorkspacePermission('schedule:read')
  readPublished(
    @Param('workspaceId') workspaceId: string,
    @Param('scheduleId', ParseUUIDPipe) scheduleId: string,
    @Param('revisionId', ParseUUIDPipe) revisionId: string,
    @Res() response: PdfResponse,
  ) {
    return this.published.summary(workspaceId, scheduleId, revisionId).then(result => {
      this.setSensitiveHeaders(response);
      response.setHeader('Content-Type', 'application/json; charset=utf-8');
      response.send(Buffer.from(JSON.stringify(result), 'utf8'));
    });
  }

  @Get('published/pdf')
  @WorkspacePermission('schedule:export')
  async publishedPdf(
    @CurrentActor() actor: ActorContext,
    @Param('workspaceId') workspaceId: string,
    @Param('scheduleId', ParseUUIDPipe) scheduleId: string,
    @Param('revisionId', ParseUUIDPipe) revisionId: string,
    @Query() query: ScheduleExportQueryDto,
    @Req() request: RequestContext,
    @Res() response: PdfResponse,
  ): Promise<void> {
    const result = await this.exports.export(actor, workspaceId, scheduleId, revisionId, query, request, true);
    this.setSensitiveHeaders(response);
    response.setHeader('Content-Type', 'application/pdf');
    response.setHeader('Content-Disposition', `attachment; filename="${result.filename}"`);
    response.send(result.buffer);
  }

  @Get('published/xlsx')
  @WorkspacePermission('schedule:export')
  async publishedXlsx(
    @CurrentActor() actor: ActorContext,
    @Param('workspaceId') workspaceId: string,
    @Param('scheduleId', ParseUUIDPipe) scheduleId: string,
    @Param('revisionId', ParseUUIDPipe) revisionId: string,
    @Req() request: RequestContext,
    @Res() response: XlsxResponse,
  ): Promise<void> {
    const result = await this.xlsxExports.export(actor, workspaceId, scheduleId, revisionId, request, true);
    this.setSensitiveHeaders(response);
    response.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    response.setHeader('Content-Disposition', `attachment; filename="${result.filename}"`);
    response.send(result.buffer);
  }

  private setSensitiveHeaders(response: PdfResponse): void {
    response.setHeader('Cache-Control', 'private, no-store, no-cache, max-age=0, must-revalidate');
    response.setHeader('Pragma', 'no-cache');
    response.setHeader('Expires', '0');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    response.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('Vary', 'Cookie, Authorization');
  }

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
    this.setSensitiveHeaders(response);
    response.send(result.buffer);
  }

  @Get('xlsx')
  @WorkspacePermission('schedule:export')
  async exportXlsx(
    @CurrentActor() actor: ActorContext,
    @Param('workspaceId') workspaceId: string,
    @Param('scheduleId', ParseUUIDPipe) scheduleId: string,
    @Param('revisionId', ParseUUIDPipe) revisionId: string,
    @Req() request: RequestContext,
    @Res() response: XlsxResponse,
  ): Promise<void> {
    const result = await this.xlsxExports.export(actor, workspaceId, scheduleId, revisionId, request);
    response.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    response.setHeader('Content-Disposition', `attachment; filename="${result.filename}"`);
    response.setHeader('Cache-Control', 'private, no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.send(result.buffer);
  }
}
