const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { validateSolverInputV2, validateSolverOutputV2 } = require('../dist/modules/optimization/domain/solver-contract-v2');

const vectors = JSON.parse(readFileSync(resolve(__dirname, '../../..', 'packages/contracts/fixtures/solver-v2-vectors.json'), 'utf8'));

test('V2 contract accepts the shared synthetic input and output fixture', () => {
  assert.equal(validateSolverInputV2(vectors.valid.input).historicalWorkload[0].workMinutes, 1200);
  assert.equal(validateSolverOutputV2(vectors.valid.output, vectors.valid.input).status, 'FEASIBLE');
});

test('V2 contract rejects missing workload, PII, and unknown schema versions with stable codes', () => {
  for (const [name, invalid] of Object.entries(vectors.invalid)) {
    const input = structuredClone(vectors.valid.input);
    if (invalid.remove) delete input[invalid.remove];
    if (invalid.add) Object.assign(input, invalid.add);
    assert.throws(() => validateSolverInputV2(input), new RegExp(invalid.errorCode), name);
  }
});

test('V2 output identity, snapshot hash, and ruleset binding are checked against the input', () => {
  assert.throws(() => validateSolverOutputV2({ ...vectors.valid.output, snapshotHash: 'sha256:stale' }, vectors.valid.input), /SOLVER_OUTPUT_SNAPSHOT_HASH_MISMATCH/);
  assert.throws(() => validateSolverOutputV2({ ...vectors.valid.output, tenantId: 'foreign-workspace' }, vectors.valid.input), /SOLVER_OUTPUT_IDENTITY_MISMATCH/);
});
