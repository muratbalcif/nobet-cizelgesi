import { AvailabilityKind, PreferenceCode } from '../domain/availability-policy';

export interface AvailabilityAuditContext {
  readonly actorId: string;
  readonly correlationId: string;
  readonly requestId: string;
  readonly eventId: string;
}

export interface LeaveRequestInput {
  readonly employeeId: string;
  readonly startsAt: Date;
  readonly endsAt: Date;
  readonly leaveType: 'ANNUAL' | 'PERSONAL' | 'UNPAID' | 'OTHER';
}

export interface AvailabilityInput {
  readonly employeeId: string;
  readonly startsAt: Date;
  readonly endsAt: Date;
  readonly kind: AvailabilityKind;
  readonly preferenceCode?: PreferenceCode;
  readonly weight?: number;
}

export interface PeriodFilter {
  readonly from: Date;
  readonly to: Date;
  readonly employeeId?: string;
  readonly leaveStatus?: 'REQUESTED' | 'APPROVED' | 'REJECTED';
  readonly availabilityKind?: AvailabilityKind;
}

export interface AvailabilityPersistence {
  listLeaves(organizationId: string, filter: PeriodFilter): Promise<unknown>;
  createLeave(organizationId: string, input: LeaveRequestInput, audit: AvailabilityAuditContext): Promise<unknown>;
  decideLeave(organizationId: string, leaveRequestId: string, status: 'APPROVED' | 'REJECTED', audit: AvailabilityAuditContext): Promise<unknown>;
  listAvailability(organizationId: string, filter: PeriodFilter): Promise<unknown>;
  createAvailability(organizationId: string, input: AvailabilityInput, audit: AvailabilityAuditContext): Promise<unknown>;
  deleteAvailability(organizationId: string, availabilityId: string, audit: AvailabilityAuditContext): Promise<void>;
  solverInput(organizationId: string, from: Date, to: Date): Promise<unknown>;
}

export const AVAILABILITY_PERSISTENCE = 'AVAILABILITY_PERSISTENCE';
