export type TemporaryStaffingReason = 'EMERGENCY_COVER' | 'SURGE_COVER' | 'OTHER';
export type TemporaryStaffingStatus = 'UNVERIFIED_EXTERNAL' | 'MANUALLY_CONFIRMED' | 'CANCELLED';

export interface TemporaryStaffingAuditContext {
  readonly actorId: string;
  readonly correlationId: string;
  readonly requestId: string;
  readonly personEventId?: string;
  readonly requestEventId: string;
}

export interface TemporaryRequestInput {
  readonly sourceUnitLabel: string;
  readonly startsAt: Date;
  readonly endsAt: Date;
  readonly reason: TemporaryStaffingReason;
}

export interface ExternalPersonInput extends TemporaryRequestInput {
  readonly displayName: string;
}

export interface TemporaryStaffingPersistence {
  listPeople(organizationId: string): Promise<unknown>;
  createPersonAndRequest(organizationId: string, input: ExternalPersonInput, audit: TemporaryStaffingAuditContext): Promise<unknown>;
  createRequest(organizationId: string, personId: string, input: TemporaryRequestInput, audit: TemporaryStaffingAuditContext): Promise<unknown>;
  confirmRequest(organizationId: string, requestId: string, actorId: string, audit: TemporaryStaffingAuditContext): Promise<unknown>;
  cancelRequest(organizationId: string, requestId: string, audit: TemporaryStaffingAuditContext): Promise<unknown>;
}

export const TEMPORARY_STAFFING_PERSISTENCE = 'TEMPORARY_STAFFING_PERSISTENCE';
