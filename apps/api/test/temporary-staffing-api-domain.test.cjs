const { test } = require('node:test');
const assert = require('node:assert/strict');
require('reflect-metadata');
const { validateSync } = require('class-validator');
const { AUTHORIZATION_POLICY } = require('../dist/modules/tenancy/presentation/access.decorators');
const { TemporaryStaffingController } = require('../dist/modules/temporary-staffing/presentation/temporary-staffing.controller');
const { TemporaryStaffingService } = require('../dist/modules/temporary-staffing/application/temporary-staffing.service');
const { CreateExternalPersonRequestDto, CreateTemporaryRequestDto } = require('../dist/modules/temporary-staffing/presentation/temporary-staffing.dto');

function errors(dto, Type) { return validateSync(Object.assign(new Type(), dto), { whitelist: true, forbidNonWhitelisted: true }); }
const validRequest = { sourceUnitLabel: 'Acil Servis B', startsAt: '2026-11-01T08:00:00+03:00', endsAt: '2026-11-01T16:00:00+03:00', reason: 'EMERGENCY_COVER' };

test('external staffing DTO rejects client-selected tenant and source identity fields', () => {
  assert.equal(errors({ displayName: 'Dış Hemşire', ...validRequest }, CreateExternalPersonRequestDto).length, 0);
  for (const forged of [{ organizationId: 'tenant' }, { sourceWorkspaceId: 'tenant' }, { sourceEmployeeId: 'person' }]) {
    assert.ok(errors({ displayName: 'Dış Hemşire', ...validRequest, ...forged }, CreateExternalPersonRequestDto).length > 0);
  }
});

test('external staffing DTO requires offset timestamps and valid reason/source label', () => {
  assert.ok(errors({ ...validRequest, startsAt: '2026-11-01T08:00:00' }, CreateExternalPersonRequestDto).length > 0);
  assert.ok(errors({ ...validRequest, sourceUnitLabel: ' ' }, CreateExternalPersonRequestDto).length > 0);
  assert.ok(errors({ ...validRequest, reason: 'SOURCE_APPROVED' }, CreateExternalPersonRequestDto).length > 0);
  assert.equal(errors({ sourceUnitLabel: 'Acil Servis B', ...validRequest }, CreateTemporaryRequestDto).length, 0);
});

test('temporary staffing reads use schedule:read and mutations use schedule:edit', () => {
  const meta = (method) => Reflect.getMetadata(AUTHORIZATION_POLICY, TemporaryStaffingController.prototype[method]);
  assert.deepEqual(meta('listPeople'), { kind: 'workspace', permission: 'schedule:read' });
  for (const method of ['createPerson', 'createRequest', 'confirm', 'cancel']) {
    assert.deepEqual(meta(method), { kind: 'workspace', permission: 'schedule:edit' });
  }
});

test('application rejects an invalid period before calling persistence', () => {
  let called = false;
  const service = new TemporaryStaffingService({ createPersonAndRequest: async () => { called = true; } });
  const invalidPeriod = { sourceUnitLabel: 'Acil Servis B', startsAt: new Date('2026-11-01T05:00:00Z'), endsAt: new Date('2026-11-01T05:00:00Z'), reason: 'EMERGENCY_COVER' };
  assert.throws(() => service.createPerson('actor', 'workspace', { displayName: 'Dış Hemşire', ...invalidPeriod }, {}), /TEMPORARY_PERIOD_INVALID/);
  assert.equal(called, false);
});
