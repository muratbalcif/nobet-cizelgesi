const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { validateSolverInputV1, validateSolverOutputV1 } = require('../dist/modules/optimization/domain/solver-contract-v1');

const vectors = JSON.parse(readFileSync(resolve(__dirname, '../../..', 'packages/contracts/fixtures/solver-v1-vectors.json'), 'utf8'));

test('shared V1 input and output fixtures are accepted', () => {
  assert.equal(validateSolverInputV1(vectors.valid.input).jobId, vectors.valid.input.jobId);
  assert.equal(validateSolverOutputV1(vectors.valid.output, vectors.valid.input).status, 'FEASIBLE');
});

test('shared V1 invalid fixtures use stable error codes', () => {
  for (const { input, errorCode } of Object.values(vectors.invalid).filter((item) => item.input)) {
    assert.throws(() => validateSolverInputV1(input), new RegExp(errorCode));
  }
  for (const { output, errorCode } of Object.values(vectors.invalid).filter((item) => item.output)) {
    assert.throws(() => validateSolverOutputV1(output), new RegExp(errorCode));
  }
});

test('output must match the immutable job, revision, tenant, hash, and ruleset identity', () => {
  for (const { field, value, errorCode } of Object.values(vectors.mismatches)) {
    const output = { ...vectors.valid.output, [field]: value };
    assert.throws(() => validateSolverOutputV1(output, vectors.valid.input), new RegExp(errorCode));
  }
  assert.throws(() => validateSolverOutputV1({ ...vectors.valid.output, revisionId: 'revision-stale' }, vectors.valid.input), /SOLVER_OUTPUT_IDENTITY_MISMATCH/);
});
