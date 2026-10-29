const { test } = require('node:test');
const assert = require('node:assert/strict');
require('reflect-metadata');
const { validateSync } = require('class-validator');
const { PeriodQueryDto, CreateLeaveRequestDto, LeaveDecisionDto, CreateAvailabilityDto } = require('../dist/modules/availability/presentation/availability.dto');
const { AvailabilityController } = require('../dist/modules/availability/presentation/availability.controller');
const { AUTHORIZATION_POLICY } = require('../dist/modules/tenancy/presentation/access.decorators');
const { AvailabilityService } = require('../dist/modules/availability/application/availability.service');

function errors(dto, Type) { return validateSync(Object.assign(new Type(), dto), { whitelist: true, forbidNonWhitelisted: true }); }

test('leave DTO rejects invalid period strings, unknown fields and client-selected status', () => {
  assert.ok(errors({ employeeId: 'not-a-uuid', startsAt: 'tomorrow', endsAt: '2026-11-01', leaveType: 'ANNUAL', status: 'APPROVED' }, CreateLeaveRequestDto).length >= 3);
  assert.ok(errors({ employeeId: '25aa2bbb-c505-4a6a-959b-490914441fca', startsAt: '2026-11-01T00:00:00', endsAt: '2026-11-02T00:00:00Z', leaveType: 'PERSONAL' }, CreateLeaveRequestDto).length > 0);
  assert.equal(errors({ employeeId: '25aa2bbb-c505-4a6a-959b-490914441fca', startsAt: '2026-11-01T00:00:00Z', endsAt: '2026-11-02T00:00:00Z', leaveType: 'PERSONAL' }, CreateLeaveRequestDto).length, 0);
});

test('period query requires an explicit timezone for every timestamp', () => {
  assert.ok(errors({ from: '2026-11-01T00:00:00', to: '2026-12-01T00:00:00Z' }, PeriodQueryDto).length > 0);
  assert.ok(errors({ from: '2026-11-01T00:00:00Z', to: '2026-12-01T00:00:00' }, PeriodQueryDto).length > 0);
  assert.equal(errors({ from: '2026-11-01T00:00:00Z', to: '2026-12-01T00:00:00+03:00' }, PeriodQueryDto).length, 0);
});

test('availability DTO validates kind-specific preference fields', () => {
  assert.ok(errors({ employeeId: '25aa2bbb-c505-4a6a-959b-490914441fca', startsAt: '2026-11-01T00:00:00', endsAt: '2026-11-02T00:00:00Z', kind: 'UNAVAILABLE' }, CreateAvailabilityDto).length > 0);
  assert.equal(errors({ employeeId: '25aa2bbb-c505-4a6a-959b-490914441fca', startsAt: '2026-11-01T00:00:00Z', endsAt: '2026-11-02T00:00:00Z', kind: 'UNAVAILABLE' }, CreateAvailabilityDto).length, 0);
  assert.equal(errors({ employeeId: '25aa2bbb-c505-4a6a-959b-490914441fca', startsAt: '2026-11-01T00:00:00Z', endsAt: '2026-11-02T00:00:00Z', kind: 'PREFERENCE', preferenceCode: 'NIGHT', weight: 4 }, CreateAvailabilityDto).length, 0);
  assert.ok(errors({ employeeId: '25aa2bbb-c505-4a6a-959b-490914441fca', startsAt: '2026-11-01T00:00:00Z', endsAt: '2026-11-02T00:00:00Z', kind: 'PREFERENCE', preferenceCode: 'NIGHT', weight: 6 }, CreateAvailabilityDto).length > 0);
  assert.ok(errors({ employeeId: '25aa2bbb-c505-4a6a-959b-490914441fca', startsAt: '2026-11-01T00:00:00Z', endsAt: '2026-11-02T00:00:00Z', kind: 'UNAVAILABLE', preferenceCode: 'NIGHT', weight: 4 }, CreateAvailabilityDto).length > 0);
});

test('availability reads use schedule:read and mutations use staff:manage', () => {
  const meta = (method) => Reflect.getMetadata(AUTHORIZATION_POLICY, AvailabilityController.prototype[method]);
  assert.deepEqual(meta('listLeaves'), { kind: 'workspace', permission: 'schedule:read' });
  assert.deepEqual(meta('createLeave'), { kind: 'workspace', permission: 'staff:manage' });
  assert.deepEqual(meta('solverInput'), { kind: 'workspace', permission: 'schedule:read' });
  assert.deepEqual(meta('createAvailability'), { kind: 'workspace', permission: 'staff:manage' });
});

test('application rejects ranges beyond 93 days before calling persistence', () => {
  let called = false;
  const service = new AvailabilityService({ solverInput: async () => { called = true; return {}; } });
  assert.throws(() => service.solverInput('workspace-id', '2026-01-01T00:00:00Z', '2026-04-05T00:00:00Z'), /AVAILABILITY_RANGE_TOO_LONG/);
  assert.equal(called, false);
});

test('application delegates valid leave requests with server-derived audit context', async () => {
  let captured;
  const service = new AvailabilityService({ createLeave: async (...args) => { captured = args; return { id: 'leave-id' }; } });
  const actor = { userId: 'server-user', permissions: [] };
  const request = { correlationId: 'corr-id', requestId: 'req-id' };
  const input = { employeeId: '25aa2bbb-c505-4a6a-959b-490914441fca', startsAt: new Date('2026-11-01T00:00:00Z'), endsAt: new Date('2026-11-02T00:00:00Z'), leaveType: 'ANNUAL' };
  assert.deepEqual(await service.createLeave(actor, 'workspace-id', input, request), { id: 'leave-id' });
  assert.equal(captured[0], 'workspace-id');
  assert.equal(captured[1], input);
  assert.equal(captured[2].actorId, 'server-user');
  assert.equal(captured[2].correlationId, 'corr-id');
});
