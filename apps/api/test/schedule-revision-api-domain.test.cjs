const { test } = require('node:test');
const assert = require('node:assert/strict');
require('reflect-metadata');
const { validateSync } = require('class-validator');
const { AUTHORIZATION_POLICY } = require('../dist/modules/tenancy/presentation/access.decorators');
const { ScheduleRevisionsController } = require('../dist/modules/scheduling/presentation/schedule-revisions.controller');
const { CreateScheduleDto, ForkScheduleRevisionDto, PublishScheduleRevisionDto, TransitionScheduleRevisionDto } = require('../dist/modules/scheduling/presentation/schedule-revision.dto');

function errors(dto, Type) { return validateSync(Object.assign(new Type(), dto), { whitelist: true, forbidNonWhitelisted: true }); }

test('schedule revision endpoints use workspace membership permissions', () => {
  const policy = (method) => Reflect.getMetadata(AUTHORIZATION_POLICY, ScheduleRevisionsController.prototype[method]);
  assert.deepEqual(policy('getSchedule'), { kind: 'workspace', permission: 'schedule:read' });
  for (const method of ['createSchedule', 'forkRevision', 'updateDraft', 'transition']) {
    assert.deepEqual(policy(method), { kind: 'workspace', permission: 'schedule:edit' });
  }
  assert.deepEqual(policy('publish'), { kind: 'workspace', permission: 'schedule:publish' });
});

test('schedule revision DTOs require tenant-safe identifiers, date ranges, and expectedVersion', () => {
  assert.equal(errors({ departmentId: 'e6a7a5ae-ea50-4736-a360-2bcb5694d001', name: 'Synthetic roster', startDate: '2026-11-01', endDate: '2026-11-30' }, CreateScheduleDto).length, 0);
  assert.ok(errors({ departmentId: 'not-a-uuid', name: 'x', startDate: '2026-02-30', endDate: '2026-11-30', organizationId: 'client-controlled' }, CreateScheduleDto).length > 0);
  assert.equal(errors({ sourceRevisionId: 'e6a7a5ae-ea50-4736-a360-2bcb5694d001', expectedVersion: 3 }, ForkScheduleRevisionDto).length, 0);
  assert.ok(errors({ sourceRevisionId: 'e6a7a5ae-ea50-4736-a360-2bcb5694d001', expectedVersion: 0 }, ForkScheduleRevisionDto).length > 0);
  assert.ok(errors({ sourceRevisionId: 'e6a7a5ae-ea50-4736-a360-2bcb5694d001', expectedVersion: Number.MAX_SAFE_INTEGER + 1 }, ForkScheduleRevisionDto).length > 0);
  assert.ok(errors({ expectedVersion: 1, status: 'ARCHIVED' }, TransitionScheduleRevisionDto).length > 0);
  assert.ok(errors({ expectedVersion: 1, status: 'PUBLISHED' }, TransitionScheduleRevisionDto).length > 0);
  assert.equal(errors({ expectedVersion: 1 }, PublishScheduleRevisionDto).length, 0);
});
