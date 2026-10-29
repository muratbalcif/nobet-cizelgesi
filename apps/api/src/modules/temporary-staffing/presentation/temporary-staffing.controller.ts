import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Req } from '@nestjs/common';
import { RequestContext } from '../../../shared/http/request-context';
import { ActorContext } from '../../tenancy/application/actor-context';
import { CurrentActor, WorkspacePermission } from '../../tenancy/presentation/access.decorators';
import { TemporaryStaffingService } from '../application/temporary-staffing.service';
import { CreateExternalPersonRequestDto, CreateTemporaryRequestDto } from './temporary-staffing.dto';

@Controller('workspaces/:workspaceId/temporary-staffing')
export class TemporaryStaffingController {
  constructor(private readonly staffing: TemporaryStaffingService) {}

  @Get('people')
  @WorkspacePermission('schedule:read')
  listPeople(@Param('workspaceId') workspaceId: string) {
    return this.staffing.listPeople(workspaceId);
  }

  @Post('people')
  @WorkspacePermission('schedule:edit')
  createPerson(@CurrentActor() actor: ActorContext, @Param('workspaceId') workspaceId: string, @Body() body: CreateExternalPersonRequestDto, @Req() request: RequestContext) {
    return this.staffing.createPerson(actor, workspaceId, { ...body, startsAt: new Date(body.startsAt), endsAt: new Date(body.endsAt) }, request);
  }

  @Post('people/:personId/requests')
  @WorkspacePermission('schedule:edit')
  createRequest(@CurrentActor() actor: ActorContext, @Param('workspaceId') workspaceId: string, @Param('personId', ParseUUIDPipe) personId: string, @Body() body: CreateTemporaryRequestDto, @Req() request: RequestContext) {
    return this.staffing.createRequest(actor, workspaceId, personId, { ...body, startsAt: new Date(body.startsAt), endsAt: new Date(body.endsAt) }, request);
  }

  @Post('requests/:requestId/confirm')
  @HttpCode(HttpStatus.OK)
  @WorkspacePermission('schedule:edit')
  confirm(@CurrentActor() actor: ActorContext, @Param('workspaceId') workspaceId: string, @Param('requestId', ParseUUIDPipe) requestId: string, @Req() request: RequestContext) {
    return this.staffing.confirm(actor, workspaceId, requestId, request);
  }

  @Post('requests/:requestId/cancel')
  @HttpCode(HttpStatus.OK)
  @WorkspacePermission('schedule:edit')
  cancel(@CurrentActor() actor: ActorContext, @Param('workspaceId') workspaceId: string, @Param('requestId', ParseUUIDPipe) requestId: string, @Req() request: RequestContext) {
    return this.staffing.cancel(actor, workspaceId, requestId, request);
  }
}
