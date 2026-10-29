import { SolverInputV2 } from '../domain/solver-contract-v2';

export interface SnapshotAuditContext {
  readonly actorId: string;
  readonly correlationId: string;
  readonly requestId: string;
  readonly eventId: string;
}

export interface SolverSnapshotStore {
  create(tenantId: string, scheduleId: string, revisionId: string, expectedVersion: number, idempotencyKey: string, audit: SnapshotAuditContext): Promise<{ jobId: string; snapshotHash: string; expiresAt: Date | null; status: 'QUEUED' | 'RUNNING' | 'COMPLETED' | 'FAILED' | 'CANCELLED' }>;
  getForWorker(jobId: string, snapshotHash: string): Promise<SolverInputV2>;
  deleteExpired(now: Date): Promise<number>;
}

export const SOLVER_SNAPSHOT_STORE = 'SOLVER_SNAPSHOT_STORE';
