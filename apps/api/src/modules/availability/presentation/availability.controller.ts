import { Body, Controller, Delete, Get, Headers, Param, Patch, Post, Query, Req } from '@nestjs/common';
import { IncomingMessage } from 'node:http';
import { RequestContext } from '../../../shared/http/request-context';
import { ActorContext } from '../../tenancy/application/actor-context';
import { CurrentActor, WorkspacePermission } from '../../tenancy/presentation/access.decorators';
import { AvailabilityService } from '../application/availability.service';
import { AvailabilityInput, LeaveRequestInput, PeriodFilter } from '../application/availability-persistence.port';
import { AvailabilityListQueryDto, CreateAvailabilityDto, CreateLeaveRequestDto, LeaveDecisionDto, LeaveListQueryDto, PeriodQueryDto } from './availability.dto';

interface RequestWithContext extends IncomingMessage, RequestContext {}

@Controller('workspaces/:workspaceId')
export class AvailabilityController {
  constructor(private readonly availability: AvailabilityService) {}

  @Get('leave-requests')
  @WorkspacePermission('schedule:read')
  listLeaves(@Param('workspaceId') workspaceId: string, @Query() query: LeaveListQueryDto) {
    return this.availability.listLeaves(workspaceId, this.filter(query, { leaveStatus: query.status }));
  }

  @Post('leave-requests')
  @WorkspacePermission('staff:manage')
  createLeave(@CurrentActor() actor: ActorContext, @Param('workspaceId') workspaceId: string, @Body() body: CreateLeaveRequestDto, @Req() request: RequestWithContext) {
    const input: LeaveRequestInput = { ...body, startsAt: new Date(body.startsAt), endsAt: new Date(body.endsAt) };
    return this.availability.createLeave(actor, workspaceId, input, request);
  }

  @Patch('leave-requests/:leaveRequestId/decision')
  @WorkspacePermission('staff:manage')
  decideLeave(@CurrentActor() actor: ActorContext, @Param('workspaceId') workspaceId: string, @Param('leaveRequestId') id: string, @Body() body: LeaveDecisionDto, @Req() request: RequestWithContext) {
    return this.availability.decideLeave(actor, workspaceId, id, body.status, request);
  }

  @Get('availability/solver-input')
  @WorkspacePermission('schedule:read')
  solverInput(@Param('workspaceId') workspaceId: string, @Query() query: PeriodQueryDto) {
    return this.availability.solverInput(workspaceId, query.from, query.to);
  }

  @Get('availability')
  @WorkspacePermission('schedule:read')
  listAvailability(@Param('workspaceId') workspaceId: string, @Query() query: AvailabilityListQueryDto) {
    return this.availability.listAvailability(workspaceId, this.filter(query, { availabilityKind: query.kind }));
  }

  @Post('availability')
  @WorkspacePermission('staff:manage')
  createAvailability(@CurrentActor() actor: ActorContext, @Param('workspaceId') workspaceId: string, @Body() body: CreateAvailabilityDto, @Req() request: RequestWithContext) {
    const input: AvailabilityInput = { ...body, startsAt: new Date(body.startsAt), endsAt: new Date(body.endsAt) };
    return this.availability.createAvailability(actor, workspaceId, input, request);
  }

  @Delete('availability/:availabilityId')
  @WorkspacePermission('staff:manage')
  async deleteAvailability(@CurrentActor() actor: ActorContext, @Param('workspaceId') workspaceId: string, @Param('availabilityId') id: string, @Req() request: RequestWithContext) {
    await this.availability.deleteAvailability(actor, workspaceId, id, request);
    return { deleted: true };
  }

  private filter(query: PeriodQueryDto, extra: Pick<PeriodFilter, 'leaveStatus' | 'availabilityKind'>): PeriodFilter {
    return { from: new Date(query.from), to: new Date(query.to), ...(query.employeeId ? { employeeId: query.employeeId } : {}), ...extra };
  }
}
