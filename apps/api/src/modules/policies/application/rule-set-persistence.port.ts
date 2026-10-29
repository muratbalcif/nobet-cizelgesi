import { RuleSetSchemaVersion, RuleSetSnapshot } from '../domain/rule-set-policy';

export interface RuleSetAuditContext {
  readonly actorId: string;
  readonly correlationId: string;
  readonly requestId: string;
  readonly eventId: string;
}

export interface RuleSetVersionRecord {
  readonly id: string;
  readonly ruleSetId: string;
  readonly organizationId: string;
  readonly version: number;
  readonly schemaVersion: number;
  readonly checksum: string;
  readonly snapshot: RuleSetSnapshot;
  readonly createdBy: string;
  readonly createdAt: Date;
}

export interface RuleSetPersistence {
  current(organizationId: string): Promise<{ current: RuleSetVersionRecord | null }>;
  history(organizationId: string): Promise<{ items: RuleSetVersionRecord[] }>;
  createVersion(organizationId: string, schemaVersion: RuleSetSchemaVersion, snapshot: RuleSetSnapshot, checksum: string, actorId: string, audit: RuleSetAuditContext): Promise<RuleSetVersionRecord>;
}

export const RULE_SET_PERSISTENCE = 'RULE_SET_PERSISTENCE';
