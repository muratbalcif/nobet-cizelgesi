import { Body, Controller, Get, Headers, Param, Patch, Post, Query, Req } from '@nestjs/common';
import { IncomingMessage } from 'node:http';
import { randomUUID } from 'node:crypto';
import { RequestContext } from '../../../shared/http/request-context';
import { ActorContext } from '../../tenancy/application/actor-context';
import { CurrentActor, WorkspacePermission } from '../../tenancy/presentation/access.decorators';
import { WorkforceService } from '../application/workforce.service';
import { CreateEmployeeDto, ListEmployeesDto, UpdateEmployeeDto } from './employee.dto';
import { parseEmployeeImportMapping } from './employee-import.dto';
import { parseEmployeeImportMultipart } from './employee-import.multipart';

interface RequestWithContext extends IncomingMessage, RequestContext {}

@Controller('workspaces/:workspaceId/employees')
@WorkspacePermission('staff:manage')
export class WorkforceController {
  constructor(private readonly workforce: WorkforceService) {}

  @Get()
  list(@Param('workspaceId') workspaceId: string, @Query() query: ListEmployeesDto) {
    return this.workforce.list(workspaceId, { ...query, active: query.active === undefined ? undefined : query.active === 'true' });
  }

  @Post()
  create(@CurrentActor() actor: ActorContext, @Param('workspaceId') workspaceId: string, @Body() body: CreateEmployeeDto, @Req() request: RequestWithContext) {
    return this.workforce.create(actor, workspaceId, { ...body, skills: body.skills ?? [], fte: body.fte ?? 1 }, request);
  }

  @Get(':employeeId')
  find(@Param('workspaceId') workspaceId: string, @Param('employeeId') employeeId: string) {
    return this.workforce.find(workspaceId, employeeId);
  }

  @Patch(':employeeId')
  update(@CurrentActor() actor: ActorContext, @Param('workspaceId') workspaceId: string, @Param('employeeId') employeeId: string, @Body() body: UpdateEmployeeDto, @Req() request: RequestWithContext) {
    return this.workforce.update(actor, workspaceId, employeeId, body, request);
  }

  @Patch(':employeeId/deactivate')
  deactivate(@CurrentActor() actor: ActorContext, @Param('workspaceId') workspaceId: string, @Param('employeeId') employeeId: string, @Req() request: RequestWithContext) {
    return this.workforce.setActive(actor, workspaceId, employeeId, false, request);
  }

  @Patch(':employeeId/activate')
  activate(@CurrentActor() actor: ActorContext, @Param('workspaceId') workspaceId: string, @Param('employeeId') employeeId: string, @Req() request: RequestWithContext) {
    return this.workforce.setActive(actor, workspaceId, employeeId, true, request);
  }

  @Post('imports/preview')
  async previewImport(@Param('workspaceId') workspaceId: string, @Req() request: RequestWithContext) {
    const multipart = await parseEmployeeImportMultipart(request);
    const file = await this.workforce.parseImportFile(multipart.file);
    const mapping = parseEmployeeImportMapping(multipart.mapping, file.headers.length);
    return this.workforce.previewImport(workspaceId, file, mapping);
  }

  @Post('imports')
  async importEmployees(
    @CurrentActor() actor: ActorContext,
    @Param('workspaceId') workspaceId: string,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Req() request: RequestWithContext,
  ) {
    const multipart = await parseEmployeeImportMultipart(request);
    const file = await this.workforce.parseImportFile(multipart.file);
    const mapping = parseEmployeeImportMapping(multipart.mapping, file.headers.length);
    return this.workforce.importEmployees(actor, workspaceId, file, multipart.file, mapping, idempotencyKey ?? '', request);
  }
}
