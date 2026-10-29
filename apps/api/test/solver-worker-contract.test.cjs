const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { createSolverWorkerRequest, validateSolverWorkerResponse } = require('../dist/modules/optimization/domain/solver-worker-contract');
const { safeSolverStderrSummary, solverResourceLimitEnvironment, solverSubprocessEnvironment } = require('../dist/modules/optimization/infrastructure/solver-process-policy');

const vectors = JSON.parse(readFileSync(resolve(__dirname, '../../..', 'packages/contracts/fixtures/solver-v2-vectors.json'), 'utf8'));

test('worker protocol wraps the verified snapshot without changing it and validates correlated response', () => {
  const input = vectors.valid.input;
  const request = createSolverWorkerRequest('correlation-123', input);
  assert.deepEqual(request, { protocolVersion: '1.0', correlationId: 'correlation-123', input });
  const response = { protocolVersion: '1.0', correlationId: 'correlation-123', output: vectors.valid.output };
  assert.equal(validateSolverWorkerResponse(response, 'correlation-123', input).status, 'FEASIBLE');
});

test('worker protocol rejects a response correlated to another request', () => {
  const response = { protocolVersion: '1.0', correlationId: 'different-request', output: vectors.valid.output };
  assert.throws(() => validateSolverWorkerResponse(response, 'correlation-123', vectors.valid.input), /SOLVER_WORKER_CORRELATION_MISMATCH/);
});

test('worker protocol rejects a response whose snapshot hash differs from the request', () => {
  const output = { ...vectors.valid.output, snapshotHash: `sha256:${'b'.repeat(64)}` };
  assert.throws(() => validateSolverWorkerResponse({ protocolVersion: '1.0', correlationId: 'correlation-123', output }, 'correlation-123', vectors.valid.input), /SOLVER_OUTPUT_SNAPSHOT_HASH_MISMATCH/);
});

test('worker protocol rejects unsupported versions and malformed envelopes with stable codes', () => {
  const response = { protocolVersion: '9.0', correlationId: 'correlation-123', output: vectors.valid.output };
  assert.throws(() => validateSolverWorkerResponse(response, 'correlation-123', vectors.valid.input), /UNSUPPORTED_SOLVER_WORKER_PROTOCOL/);
  assert.throws(() => validateSolverWorkerResponse({}, 'correlation-123', vectors.valid.input), /SOLVER_WORKER_RESPONSE_INVALID/);
});

test('solver process limits are bounded by the job timeout and reject unsafe configuration', () => {
  assert.deepEqual(solverResourceLimitEnvironment(40, '120', '1024'), { SOLVER_MAX_CPU_SECONDS: '40', SOLVER_MAX_MEMORY_MB: '1024' });
  assert.throws(() => solverResourceLimitEnvironment(40, '0', '1024'), /SOLVER_RESOURCE_LIMIT_CONFIG_INVALID/);
  const childEnv = solverSubprocessEnvironment(40, { PATH: '/usr/bin', DATABASE_URL: 'postgres://secret', AUTH_ACCESS_TOKEN_SECRET: 'secret', SOLVER_MAX_MEMORY_MB: '512' });
  assert.equal(childEnv.SOLVER_MAX_CPU_SECONDS, '40');
  assert.equal(childEnv.SOLVER_MAX_MEMORY_MB, '512');
  assert.equal(childEnv.DATABASE_URL, undefined);
  assert.equal(childEnv.AUTH_ACCESS_TOKEN_SECRET, undefined);
});

test('stderr summaries retain only safe codes, byte count and digest', () => {
  const raw = Buffer.from('ENGINE_ERROR\npatient-secret@example.test\n/Users/private/path\n');
  const summary = safeSolverStderrSummary(raw);
  assert.equal(summary.bytes, raw.length);
  assert.match(summary.sha256, /^[a-f0-9]{64}$/u);
  assert.deepEqual(summary.codes, ['ENGINE_ERROR']);
  assert.equal(JSON.stringify(summary).includes('patient-secret'), false);
});
