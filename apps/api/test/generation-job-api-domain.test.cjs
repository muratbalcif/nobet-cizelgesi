require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { plainToInstance } = require('class-transformer');
const { validate } = require('class-validator');
const { CreateSolverSnapshotDto } = require('../dist/modules/optimization/presentation/solver-snapshot.dto');
const { GenerationJobsController } = require('../dist/modules/optimization/presentation/generation-jobs.controller');
const { SolverSnapshotsController } = require('../dist/modules/optimization/presentation/solver-snapshots.controller');
const { AUTHORIZATION_POLICY } = require('../dist/modules/tenancy/presentation/access.decorators');

async function errors(value, type) { return validate(plainToInstance(type, value)); }

test('generation snapshot creation requires an idempotency UUID and expected revision version', async () => {
  assert.equal((await errors({ expectedVersion: 2, idempotencyKey: 'e6a7a5ae-ea50-4736-a360-2bcb5694d001' }, CreateSolverSnapshotDto)).length, 0);
  assert.ok((await errors({ expectedVersion: 2 }, CreateSolverSnapshotDto)).length > 0);
  assert.ok((await errors({ expectedVersion: 2, idempotencyKey: 'same-key' }, CreateSolverSnapshotDto)).length > 0);
  assert.ok((await errors({ expectedVersion: 0, idempotencyKey: 'e6a7a5ae-ea50-4736-a360-2bcb5694d001' }, CreateSolverSnapshotDto)).length > 0);
});

test('status is read-only permission; cancellation and retry require schedule generation permission', () => {
  const policy = (controller, method) => Reflect.getMetadata(AUTHORIZATION_POLICY, controller.prototype[method]);
  assert.deepEqual(policy(GenerationJobsController, 'get'), { kind: 'workspace', permission: 'schedule:read' });
  assert.deepEqual(policy(GenerationJobsController, 'cancel'), { kind: 'workspace', permission: 'schedule:generate' });
  assert.deepEqual(policy(GenerationJobsController, 'retry'), { kind: 'workspace', permission: 'schedule:generate' });
  assert.deepEqual(policy(SolverSnapshotsController, 'create'), { kind: 'workspace', permission: 'schedule:generate' });
});
