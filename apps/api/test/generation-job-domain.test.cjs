const { test } = require('node:test');
const assert = require('node:assert/strict');
const { transitionGenerationJob, assertGenerationJobIdentity, generationRetryDelayMs } = require('../dist/modules/optimization/domain/generation-job');

const job = () => ({
  jobId: 'job-a', tenantId: 'tenant-a', scheduleId: 'schedule-a', revisionId: 'revision-a',
  snapshotHash: `sha256:${'a'.repeat(64)}`, idempotencyKey: 'request-a', status: 'QUEUED',
  progress: 0, attempts: 0, maxAttempts: 3, timeoutSeconds: 30, errorCode: null,
});

test('generation job follows the allowed queued, running and completed lifecycle', () => {
  const running = transitionGenerationJob(job(), { type: 'START' });
  assert.equal(running.status, 'RUNNING');
  assert.equal(running.attempts, 1);
  assert.equal(transitionGenerationJob(running, { type: 'PROGRESS', progress: 45 }).progress, 45);
  const completed = transitionGenerationJob(running, { type: 'COMPLETE' });
  assert.equal(completed.status, 'COMPLETED');
  assert.equal(completed.progress, 100);
  assert.throws(() => transitionGenerationJob(completed, { type: 'START' }), /GENERATION_JOB_TERMINAL/u);
});

test('failure can retry within the attempt limit, while cancellation is terminal', () => {
  const running = transitionGenerationJob(job(), { type: 'START' });
  const failed = transitionGenerationJob(running, { type: 'FAIL', errorCode: 'SOLVER_TIMEOUT' });
  assert.equal(failed.status, 'FAILED');
  assert.equal(transitionGenerationJob(failed, { type: 'RETRY' }).status, 'QUEUED');
  assert.throws(() => transitionGenerationJob({ ...failed, attempts: 3 }, { type: 'RETRY' }), /GENERATION_JOB_RETRY_LIMIT/u);
  assert.equal(transitionGenerationJob(job(), { type: 'CANCEL' }).status, 'CANCELLED');
  assert.throws(() => transitionGenerationJob(transitionGenerationJob(job(), { type: 'CANCEL' }), { type: 'START' }), /GENERATION_JOB_TERMINAL/u);
});

test('progress, snapshot identity and tenant scope are validated', () => {
  assert.throws(() => transitionGenerationJob(job(), { type: 'PROGRESS', progress: 101 }), /GENERATION_JOB_PROGRESS_INVALID/u);
  assert.throws(() => assertGenerationJobIdentity(job(), { ...job(), tenantId: 'tenant-b' }), /GENERATION_JOB_IDENTITY_MISMATCH/u);
  assert.throws(() => assertGenerationJobIdentity(job(), { ...job(), snapshotHash: `sha256:${'b'.repeat(64)}` }), /GENERATION_JOB_IDENTITY_MISMATCH/u);
});

test('retry delay is deterministic, bounded and exponential', () => {
  assert.equal(generationRetryDelayMs(1), 1000);
  assert.equal(generationRetryDelayMs(2), 2000);
  assert.equal(generationRetryDelayMs(10), 60000);
});
