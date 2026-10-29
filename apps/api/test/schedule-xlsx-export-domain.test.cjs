const { test } = require('node:test');
const assert = require('node:assert/strict');
const { ScheduleXlsxExportService } = require('../dist/modules/scheduling/application/schedule-xlsx-export.service');
const { ScheduleExportController } = require('../dist/modules/scheduling/presentation/schedule-export.controller');
const { AUTHORIZATION_POLICY } = require('../dist/modules/tenancy/presentation/access.decorators');
const { METHOD_METADATA, PATH_METADATA } = require('@nestjs/common/constants');
const { permissionsForRole } = require('../dist/modules/tenancy/domain/access-policy');

const snapshot = { workspaceId: 'w1', scheduleId: 's1', revisionId: 'r1', revisionVersion: 4, revision: { revisionNumber: 2 } };

test('XLSX export reads the explicit revision, renders first and records format-specific audit metadata', async () => {
  const calls = [];
  const service = new ScheduleXlsxExportService(
    { load: async (...args) => { calls.push(['load', ...args]); return snapshot; } },
    { render: async (...args) => { calls.push(['render', ...args]); return Buffer.from('PK\x03\x04synthetic-xlsx'); } },
    { record: async (...args) => { calls.push(['audit', ...args]); } },
  );
  const result = await service.export({ userId: 'u1' }, 'w1', 's1', 'r1', { correlationId: 'c1', requestId: 'q1' });
  assert.equal(result.buffer.subarray(0, 4).toString('binary'), 'PK\x03\x04');
  assert.equal(result.filename, 'nobet-cizelgesi-r2.xlsx');
  assert.deepEqual(calls.map(([kind]) => kind), ['load', 'render', 'audit']);
  assert.deepEqual(calls[0].slice(1), ['w1', 's1', 'r1']);
  assert.equal(calls[2][1].format, 'xlsx');
  assert.equal(calls[2][1].revisionVersion, 4);
  assert.equal(calls[2][1].correlationId, 'c1');
});

test('XLSX render failure does not create an audit event', async () => {
  let auditCount = 0;
  const service = new ScheduleXlsxExportService({ load: async () => snapshot }, { render: async () => { throw new Error('render failed'); } }, { record: async () => { auditCount++; } });
  await assert.rejects(service.export({ userId: 'u1' }, 'w1', 's1', 'r1', { correlationId: 'c1', requestId: 'q1' }), /render failed/u);
  assert.equal(auditCount, 0);
});

test('XLSX route requires workspace schedule:export permission and returns an attachment', () => {
  assert.deepEqual(Reflect.getMetadata(AUTHORIZATION_POLICY, ScheduleExportController.prototype.exportXlsx), { kind: 'workspace', permission: 'schedule:export' });
  assert.equal(Reflect.getMetadata(PATH_METADATA, ScheduleExportController.prototype.exportXlsx), 'xlsx');
  assert.equal(Reflect.getMetadata(METHOD_METADATA, ScheduleExportController.prototype.exportXlsx), 0);
  assert.equal(permissionsForRole('OWNER').includes('schedule:export'), true);
  assert.equal(permissionsForRole('SCHEDULER').includes('schedule:export'), true);
  assert.equal(permissionsForRole('VIEWER').includes('schedule:export'), false);
});
