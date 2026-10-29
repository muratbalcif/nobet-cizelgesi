export type GenerationJobStatus = 'QUEUED' | 'RUNNING' | 'COMPLETED' | 'FAILED' | 'CANCELLED';

export interface GenerationJobState {
  readonly jobId: string;
  readonly tenantId: string;
  readonly scheduleId: string;
  readonly revisionId: string;
  readonly snapshotHash: string;
  readonly idempotencyKey: string;
  readonly status: GenerationJobStatus;
  readonly progress: number;
  readonly attempts: number;
  readonly maxAttempts: number;
  readonly timeoutSeconds: number;
  readonly errorCode: string | null;
}

export type GenerationJobCommand =
  | { readonly type: 'START' }
  | { readonly type: 'PROGRESS'; readonly progress: number }
  | { readonly type: 'COMPLETE' }
  | { readonly type: 'FAIL'; readonly errorCode: string }
  | { readonly type: 'CANCEL' }
  | { readonly type: 'RETRY' };

export function transitionGenerationJob<T extends GenerationJobState>(job: T, command: GenerationJobCommand): T {
  if (!Number.isInteger(job.progress) || job.progress < 0 || job.progress > 100
    || !Number.isInteger(job.attempts) || job.attempts < 0
    || !Number.isInteger(job.maxAttempts) || job.maxAttempts < 1 || job.attempts > job.maxAttempts
    || !Number.isInteger(job.timeoutSeconds) || job.timeoutSeconds < 1 || job.timeoutSeconds > 3600) {
    throw new Error('GENERATION_JOB_STATE_INVALID');
  }
  switch (command.type) {
    case 'START':
      if (job.status !== 'QUEUED' || job.attempts >= job.maxAttempts) throw new Error('GENERATION_JOB_TERMINAL');
      return { ...job, status: 'RUNNING', attempts: job.attempts + 1, progress: Math.max(1, job.progress), errorCode: null };
    case 'PROGRESS':
      if (job.status !== 'RUNNING' || !Number.isInteger(command.progress) || command.progress < job.progress || command.progress > 99) {
        throw new Error('GENERATION_JOB_PROGRESS_INVALID');
      }
      return { ...job, progress: command.progress };
    case 'COMPLETE':
      if (job.status !== 'RUNNING') throw new Error('GENERATION_JOB_TERMINAL');
      return { ...job, status: 'COMPLETED', progress: 100, errorCode: null };
    case 'FAIL':
      if (job.status !== 'RUNNING' || !/^[A-Z0-9_]{1,64}$/u.test(command.errorCode)) throw new Error('GENERATION_JOB_TERMINAL');
      return { ...job, status: 'FAILED', errorCode: command.errorCode };
    case 'CANCEL':
      if (job.status === 'COMPLETED' || job.status === 'CANCELLED') throw new Error('GENERATION_JOB_TERMINAL');
      return { ...job, status: 'CANCELLED', errorCode: null };
    case 'RETRY':
      if (job.status !== 'FAILED') throw new Error('GENERATION_JOB_NOT_RETRYABLE');
      if (job.attempts >= job.maxAttempts) throw new Error('GENERATION_JOB_RETRY_LIMIT');
      return { ...job, status: 'QUEUED', progress: 0, errorCode: null };
  }
}

export function assertGenerationJobIdentity(expected: Pick<GenerationJobState, 'jobId' | 'tenantId' | 'scheduleId' | 'revisionId' | 'snapshotHash'>,
  actual: Pick<GenerationJobState, 'jobId' | 'tenantId' | 'scheduleId' | 'revisionId' | 'snapshotHash'>): void {
  if (expected.jobId !== actual.jobId || expected.tenantId !== actual.tenantId || expected.scheduleId !== actual.scheduleId
    || expected.revisionId !== actual.revisionId || expected.snapshotHash !== actual.snapshotHash) {
    throw new Error('GENERATION_JOB_IDENTITY_MISMATCH');
  }
}

export function generationRetryDelayMs(attempt: number): number {
  if (!Number.isInteger(attempt) || attempt < 1) throw new Error('GENERATION_JOB_ATTEMPT_INVALID');
  return Math.min(60_000, 1000 * 2 ** Math.min(attempt - 1, 16));
}
