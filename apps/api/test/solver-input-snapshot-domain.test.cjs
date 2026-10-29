const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { buildSolverInputSnapshotV2, canonicalizeJson } = require('../dist/modules/optimization/domain/solver-input-snapshot');

const vector = JSON.parse(readFileSync(resolve(__dirname, '../../..', 'packages/contracts/fixtures/solver-v2-vectors.json'), 'utf8')).valid.input;

function withoutHash(payload) {
  const { snapshotHash, ...value } = structuredClone(payload);
  return value;
}

test('canonical JSON sorts object keys recursively and has stable bytes', () => {
  assert.equal(canonicalizeJson({ b: 1, a: { d: 3, c: 2 } }), '{"a":{"c":2,"d":3},"b":1}');
});

test('equivalent input key and unordered collection order produce the same SHA-256 snapshot hash', () => {
  const first = buildSolverInputSnapshotV2(withoutHash(vector));
  const reordered = withoutHash(vector);
  reordered.employees.reverse();
  reordered.employees[0].skillCodes.reverse();
  reordered.shifts.reverse();
  reordered.historicalWorkload.reverse();
  const second = buildSolverInputSnapshotV2(reordered);
  assert.equal(first.snapshotHash, second.snapshotHash);
  assert.match(first.snapshotHash, /^sha256:[a-f0-9]{64}$/u);
  assert.equal(first.payload.snapshotHash, first.snapshotHash);
  assert.ok(first.canonicalJson.includes(first.snapshotHash));
});

test('a changed historical workload changes the hash and cannot mutate a built snapshot', () => {
  const input = withoutHash(vector);
  const built = buildSolverInputSnapshotV2(input);
  input.historicalWorkload[0].workMinutes += 10;
  assert.equal(built.payload.historicalWorkload[0].workMinutes, 1200);
  assert.notEqual(built.snapshotHash, buildSolverInputSnapshotV2(input).snapshotHash);
  built.payload.historicalWorkload[0].workMinutes = 9;
  assert.equal(built.payload.historicalWorkload[0].workMinutes, 1200);
});

test('personal names and unknown fields are rejected before hashing', () => {
  const input = withoutHash(vector);
  input.employees[0].name = 'Synthetic person name';
  assert.throws(() => buildSolverInputSnapshotV2(input), /SOLVER_INPUT_V2_SCHEMA_INVALID/);
});
