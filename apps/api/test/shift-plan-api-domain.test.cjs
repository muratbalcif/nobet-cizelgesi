const { test } = require('node:test');
const assert = require('node:assert/strict');
require('reflect-metadata');
const { validateSync } = require('class-validator');
const { AUTHORIZATION_POLICY } = require('../dist/modules/tenancy/presentation/access.decorators');
const { ShiftTypesController } = require('../dist/modules/scheduling/presentation/shift-types.controller');
const { ShiftPlanController } = require('../dist/modules/scheduling/presentation/shift-plan.controller');
const { ShiftNeedsController } = require('../dist/modules/scheduling/presentation/shift-needs.controller');
const { ShiftPlanService } = require('../dist/modules/scheduling/application/shift-plan.service');
const { CreateShiftTypeDto, ShiftPlanRangeDto } = require('../dist/modules/scheduling/presentation/shift-plan.dto');

function errors(dto, Type) { return validateSync(Object.assign(new Type(), dto), { whitelist: true, forbidNonWhitelisted: true }); }

test('shift type DTO accepts standard and custom durations but rejects unsafe values', () => {
  for (const durationMinutes of [480, 720, 1440, 555]) {
    assert.equal(errors({ code: 'NIGHT_A', name: 'Gece A', startMinute: 1200, durationMinutes, period: 'NIGHT' }, CreateShiftTypeDto).length, 0);
  }
  assert.ok(errors({ code: 'NIGHT_A', name: 'Gece A', startMinute: 1440, durationMinutes: 480, period: 'NIGHT' }, CreateShiftTypeDto).length > 0);
  assert.ok(errors({ code: 'NIGHT_A', name: 'Gece A', startMinute: 1200, durationMinutes: 1441, period: 'NIGHT' }, CreateShiftTypeDto).length > 0);
  assert.ok(errors({ code: 'x', name: 'x', startMinute: 0, durationMinutes: 480, period: 'DAY', active: false }, CreateShiftTypeDto).length > 0);
});

test('daily needs query requires real ISO calendar dates', () => {
  assert.equal(errors({ from: '2026-11-01', to: '2026-11-30' }, ShiftPlanRangeDto).length, 0);
  assert.ok(errors({ from: '2026-02-30', to: '2026-11-30' }, ShiftPlanRangeDto).length > 0);
  assert.ok(errors({ from: '2026-11-01T00:00:00Z', to: '2026-11-30' }, ShiftPlanRangeDto).length > 0);
});

test('shift plan reads use schedule:read and mutations use schedule:edit', () => {
  const meta = (controller, method) => Reflect.getMetadata(AUTHORIZATION_POLICY, controller.prototype[method]);
  assert.deepEqual(meta(ShiftTypesController, 'list'), { kind: 'workspace', permission: 'schedule:read' });
  assert.deepEqual(meta(ShiftTypesController, 'create'), { kind: 'workspace', permission: 'schedule:edit' });
  assert.deepEqual(meta(ShiftPlanController, 'dailyNeeds'), { kind: 'workspace', permission: 'schedule:read' });
  assert.deepEqual(meta(ShiftNeedsController, 'createRule'), { kind: 'workspace', permission: 'schedule:edit' });
});

test('daily needs service rejects reversed and over-93-day inclusive ranges before persistence', async () => {
  let called = false;
  const service = new ShiftPlanService({ listDailyNeeds: async () => { called = true; return {}; } });
  assert.throws(() => service.dailyNeeds('workspace-id', '2026-01-03', '2026-01-02'), /SHIFT_PLAN_DATE_RANGE_INVALID/);
  assert.throws(() => service.dailyNeeds('workspace-id', '2026-01-01', '2026-04-04'), /SHIFT_PLAN_RANGE_TOO_LONG/);
  assert.equal(called, false);
});
