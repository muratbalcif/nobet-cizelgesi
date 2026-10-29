const { test } = require('node:test');
const assert = require('node:assert/strict');
require('reflect-metadata');
const { validateSync } = require('class-validator');
const { AUTHORIZATION_POLICY } = require('../dist/modules/tenancy/presentation/access.decorators');
const { ScheduleRevisionsController } = require('../dist/modules/scheduling/presentation/schedule-revisions.controller');
const { ScheduleGenerationController } = require('../dist/modules/optimization/presentation/schedule-generation.controller');
const { WorkspaceGenerationJobsController } = require('../dist/modules/optimization/presentation/workspace-generation-jobs.controller');
const { ScheduleRevisionService } = require('../dist/modules/scheduling/application/schedule-revision.service');
const { assertAssignmentCommand } = require('../dist/modules/scheduling/domain/schedule-assignment');
const { GenerateScheduleDto } = require('../dist/modules/optimization/presentation/schedule-generation.dto');
const { AssignmentCommandDto, CompareScheduleRevisionsDto, CreateScheduleDto, ForkScheduleRevisionDto, PublishScheduleRevisionDto, ScheduleRevisionPageDto, TransitionScheduleRevisionDto } = require('../dist/modules/scheduling/presentation/schedule-revision.dto');

function errors(dto, Type) { return validateSync(Object.assign(new Type(), dto), { whitelist: true, forbidNonWhitelisted: true }); }

test('schedule revision endpoints use workspace membership permissions', () => {
  const policy = (method) => Reflect.getMetadata(AUTHORIZATION_POLICY, ScheduleRevisionsController.prototype[method]);
  assert.deepEqual(policy('getSchedule'), { kind: 'workspace', permission: 'schedule:read' });
  assert.deepEqual(policy('compareRevisions'), { kind: 'workspace', permission: 'schedule:read' });
  for (const method of ['createSchedule', 'forkRevision', 'updateDraft', 'transition']) {
    assert.deepEqual(policy(method), { kind: 'workspace', permission: 'schedule:edit' });
  }
  assert.deepEqual(policy('publish'), { kind: 'workspace', permission: 'schedule:publish' });
});

test('schedule publication has a dedicated endpoint and validates idempotency before persistence', async () => {
  const calls = [];
  const service = new ScheduleRevisionService({
    publishRevision: (...args) => { calls.push(args); return Promise.resolve({ status: 'PUBLISHED' }); },
    transitionRevision: (...args) => { calls.push(args); return Promise.resolve({}); },
  });
  const actor = { userId: 'user-1' };
  const request = { correlationId: 'correlation-1', requestId: 'request-1' };
  const key = 'd134b2b5-e441-4afd-8c54-33069d6ba4e4';

  await assert.rejects(Promise.resolve().then(() => service.publishRevision(actor, 'workspace-1', 'schedule-1', 'revision-1', 2, 'invalid', request)),
    (error) => error.getResponse()?.message === 'SCHEDULE_PUBLISH_IDEMPOTENCY_KEY_INVALID');
  await assert.rejects(Promise.resolve().then(() => service.transitionRevision(actor, 'workspace-1', 'schedule-1', 'revision-1', 2, 'PUBLISHED', request)),
    (error) => error.getResponse()?.message === 'SCHEDULE_PUBLISH_ENDPOINT_REQUIRED');
  assert.equal(calls.length, 0);

  assert.deepEqual(await service.publishRevision(actor, 'workspace-1', 'schedule-1', 'revision-1', 2, key, request), { status: 'PUBLISHED' });
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].slice(0, 5), ['workspace-1', 'schedule-1', 'revision-1', 2, key]);
  assert.equal(calls[0][5].actorId, 'user-1');
});

test('schedule revision DTOs require tenant-safe identifiers, date ranges, and expectedVersion', () => {
  assert.equal(errors({ departmentId: 'e6a7a5ae-ea50-4736-a360-2bcb5694d001', name: 'Synthetic roster', startDate: '2026-11-01', endDate: '2026-11-30' }, CreateScheduleDto).length, 0);
  assert.ok(errors({ departmentId: 'not-a-uuid', name: 'x', startDate: '2026-02-30', endDate: '2026-11-30', organizationId: 'client-controlled' }, CreateScheduleDto).length > 0);
  assert.equal(errors({ sourceRevisionId: 'e6a7a5ae-ea50-4736-a360-2bcb5694d001', expectedVersion: 3 }, ForkScheduleRevisionDto).length, 0);
  assert.ok(errors({ sourceRevisionId: 'e6a7a5ae-ea50-4736-a360-2bcb5694d001', expectedVersion: 0 }, ForkScheduleRevisionDto).length > 0);
  assert.ok(errors({ sourceRevisionId: 'e6a7a5ae-ea50-4736-a360-2bcb5694d001', expectedVersion: Number.MAX_SAFE_INTEGER + 1 }, ForkScheduleRevisionDto).length > 0);
  assert.ok(errors({ expectedVersion: 1, status: 'ARCHIVED' }, TransitionScheduleRevisionDto).length > 0);
  assert.ok(errors({ expectedVersion: 1, status: 'PUBLISHED' }, TransitionScheduleRevisionDto).length > 0);
  assert.ok(errors({ expectedVersion: 1 }, PublishScheduleRevisionDto).length > 0);
  assert.ok(errors({ expectedVersion: 1, idempotencyKey: 'bad' }, PublishScheduleRevisionDto).length > 0);
  assert.equal(errors({ expectedVersion: 1, idempotencyKey: 'd134b2b5-e441-4afd-8c54-33069d6ba4e4' }, PublishScheduleRevisionDto).length, 0);
});

test('assignment commands accept the exact fields required by each operation', () => {
  const shiftId = 'e6a7a5ae-ea50-4736-a360-2bcb5694d001';
  const employeeId = 'a1571cf4-4e55-4aef-a80f-d9190e291eb5';
  const replacementEmployeeId = '20c526a9-a5b1-4b96-a539-4d6d35433c15';

  assert.equal(assertAssignmentCommand({ expectedVersion: 1, operation: 'ASSIGN', shiftId, employeeId }), undefined);
  assert.equal(assertAssignmentCommand({ expectedVersion: 2, operation: 'REMOVE', shiftId, employeeId }), undefined);
  assert.equal(assertAssignmentCommand({ expectedVersion: 3, operation: 'REPLACE', shiftId, employeeId, replacementEmployeeId }), undefined);
  assert.equal(assertAssignmentCommand({ expectedVersion: 3, operation: 'SWAP', shiftId, employeeId, replacementEmployeeId, sourceAssignmentShiftId: 'a10c5218-4d12-41b9-a67f-4d898670a823' }), undefined);
  assert.equal(assertAssignmentCommand({ expectedVersion: 3, operation: 'MOVE', shiftId, employeeId, sourceAssignmentShiftId: 'a10c5218-4d12-41b9-a67f-4d898670a823' }), undefined);
  assert.throws(() => assertAssignmentCommand({ expectedVersion: 3, operation: 'SWAP', shiftId, employeeId, replacementEmployeeId }), { message: 'SCHEDULE_ASSIGNMENT_SWAP_SOURCE_REQUIRED' });
  assert.throws(() => assertAssignmentCommand({ expectedVersion: 3, operation: 'MOVE', shiftId, employeeId }), { message: 'SCHEDULE_ASSIGNMENT_SWAP_SOURCE_REQUIRED' });
  assert.throws(() => assertAssignmentCommand({ expectedVersion: 1, operation: 'ASSIGN', shiftId }), { message: 'SCHEDULE_ASSIGNMENT_EMPLOYEE_REQUIRED' });
  assert.throws(() => assertAssignmentCommand({ expectedVersion: 1, operation: 'REPLACE', shiftId, employeeId }), { message: 'SCHEDULE_ASSIGNMENT_REPLACEMENT_REQUIRED' });
  assert.throws(() => assertAssignmentCommand({ expectedVersion: 1, operation: 'REPLACE', shiftId, employeeId, replacementEmployeeId: employeeId }), { message: 'SCHEDULE_ASSIGNMENT_REPLACEMENT_MUST_DIFFER' });
  assert.throws(() => assertAssignmentCommand({ expectedVersion: 1, operation: 'ASSIGN', shiftId, employeeId, replacementEmployeeId }), { message: 'SCHEDULE_ASSIGNMENT_UNEXPECTED_REPLACEMENT' });
  assert.throws(() => assertAssignmentCommand({ expectedVersion: 0, operation: 'ASSIGN', shiftId, employeeId }), { message: 'SCHEDULE_REVISION_VERSION_INVALID' });
  assert.throws(() => assertAssignmentCommand({ expectedVersion: Number.MAX_SAFE_INTEGER + 1, operation: 'ASSIGN', shiftId, employeeId }), { message: 'SCHEDULE_REVISION_VERSION_INVALID' });
  assert.throws(() => assertAssignmentCommand({ expectedVersion: 1, operation: 'UNKNOWN', shiftId, employeeId }), { message: 'SCHEDULE_ASSIGNMENT_OPERATION_INVALID' });
});

test('assignment endpoint is workspace-scoped and DTO rejects tenant fields and operation mismatches', () => {
  const policy = Reflect.getMetadata(AUTHORIZATION_POLICY, ScheduleRevisionsController.prototype.changeAssignments);
  assert.deepEqual(policy, { kind: 'workspace', permission: 'schedule:edit' });
  const shiftId = 'e6a7a5ae-ea50-4736-a360-2bcb5694d001';
  const employeeId = 'a1571cf4-4e55-4aef-a80f-d9190e291eb5';
  const replacementEmployeeId = '20c526a9-a5b1-4b96-a539-4d6d35433c15';
  assert.equal(errors({ expectedVersion: 2, operation: 'ASSIGN', shiftId, employeeId }, AssignmentCommandDto).length, 0);
  assert.equal(errors({ expectedVersion: 3, operation: 'REMOVE', shiftId, employeeId }, AssignmentCommandDto).length, 0);
  assert.equal(errors({ expectedVersion: 4, operation: 'REPLACE', shiftId, employeeId, replacementEmployeeId }, AssignmentCommandDto).length, 0);
  assert.ok(errors({ expectedVersion: 1, operation: 'ASSIGN', shiftId, employeeId, replacementEmployeeId }, AssignmentCommandDto).length > 0);
  assert.ok(errors({ expectedVersion: 1, operation: 'REPLACE', shiftId, employeeId }, AssignmentCommandDto).length > 0);
  assert.equal(errors({ expectedVersion: 4, operation: 'SWAP', shiftId, employeeId, replacementEmployeeId, sourceAssignmentShiftId: 'a10c5218-4d12-41b9-a67f-4d898670a823' }, AssignmentCommandDto).length, 0);
  assert.equal(errors({ expectedVersion: 4, operation: 'MOVE', shiftId, employeeId, sourceAssignmentShiftId: 'a10c5218-4d12-41b9-a67f-4d898670a823' }, AssignmentCommandDto).length, 0);
  assert.ok(errors({ expectedVersion: 0, operation: 'REMOVE', shiftId, employeeId }, AssignmentCommandDto).length > 0);
  assert.ok(errors({ expectedVersion: 1, operation: 'REMOVE', shiftId, employeeId, organizationId: 'client-selected' }, AssignmentCommandDto).length > 0);
});

test('schedule assignment service passes workspace command and request audit context to persistence', async () => {
  const calls = [];
  const service = new ScheduleRevisionService({ changeAssignments: (...args) => { calls.push(args); return Promise.resolve({ version: 2 }); } });
  const command = { expectedVersion: 1, operation: 'ASSIGN', shiftId: 'e6a7a5ae-ea50-4736-a360-2bcb5694d001', employeeId: 'a1571cf4-4e55-4aef-a80f-d9190e291eb5' };
  const actor = { userId: 'user-1' };
  const request = { correlationId: 'correlation-1', requestId: 'request-1' };

  const result = await service.changeAssignments(actor, 'workspace-1', 'schedule-1', 'revision-1', command, request);

  assert.deepEqual(result, { version: 2 });
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], 'workspace-1');
  assert.equal(calls[0][1], 'schedule-1');
  assert.equal(calls[0][2], 'revision-1');
  assert.deepEqual(calls[0][3], command);
  assert.equal(calls[0][4].actorId, 'user-1');
  assert.equal(calls[0][4].correlationId, 'correlation-1');
  assert.equal(calls[0][4].requestId, 'request-1');
  assert.match(calls[0][4].eventId, /^[0-9a-f-]{36}$/u);
});

test('schedule generation endpoints require workspace permissions and idempotent revision input', () => {
  const generationPolicy = Reflect.getMetadata(AUTHORIZATION_POLICY, ScheduleGenerationController.prototype.generate);
  assert.deepEqual(generationPolicy, { kind: 'workspace', permission: 'schedule:generate' });
  assert.deepEqual(Reflect.getMetadata(AUTHORIZATION_POLICY, WorkspaceGenerationJobsController.prototype.get),
    { kind: 'workspace', permission: 'schedule:read' });
  assert.deepEqual(Reflect.getMetadata(AUTHORIZATION_POLICY, WorkspaceGenerationJobsController.prototype.cancel),
    { kind: 'workspace', permission: 'schedule:generate' });
  assert.equal(errors({ revisionId: 'e6a7a5ae-ea50-4736-a360-2bcb5694d001', expectedVersion: 1,
    idempotencyKey: 'd134b2b5-e441-4afd-8c54-33069d6ba4e4' }, GenerateScheduleDto).length, 0);
  assert.ok(errors({ revisionId: 'not-a-uuid', expectedVersion: 0, idempotencyKey: 'bad', organizationId: 'client-controlled' }, GenerateScheduleDto).length > 0);
  assert.equal(errors({}, ScheduleRevisionPageDto).length, 0);
  assert.ok(errors({ page: 1, pageSize: 101 }, ScheduleRevisionPageDto).length > 0);
  const baseRevisionId = 'e6a7a5ae-ea50-4736-a360-2bcb5694d001';
  const targetRevisionId = 'a10c5218-4d12-41b9-a67f-4d898670a823';
  assert.equal(errors({ baseRevisionId, targetRevisionId }, CompareScheduleRevisionsDto).length, 0);
  assert.ok(errors({ baseRevisionId, targetRevisionId: baseRevisionId }, CompareScheduleRevisionsDto).length > 0);
  assert.ok(errors({ baseRevisionId: 'bad', targetRevisionId }, CompareScheduleRevisionsDto).length > 0);
});
