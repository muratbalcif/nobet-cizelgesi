const { test } = require('node:test');
const assert = require('node:assert/strict');
const { ScheduleExportService } = require('../dist/modules/scheduling/application/schedule-export.service');
const { ScheduleExportController } = require('../dist/modules/scheduling/presentation/schedule-export.controller');
const { AUTHORIZATION_POLICY } = require('../dist/modules/tenancy/presentation/access.decorators');
const { ScheduleExportQueryDto } = require('../dist/modules/scheduling/presentation/schedule-export.dto');
const { validateSync } = require('class-validator');
const { permissionsForRole } = require('../dist/modules/tenancy/domain/access-policy');

const snapshot = { workspaceId: 'w1', scheduleId: 's1', revisionId: 'r1', revisionVersion: 4, revision: { revisionNumber: 2 } };

test('schedule export uses the explicit revision and audits only after PDF rendering succeeds', async () => {
  const calls = [];
  const service = new ScheduleExportService(
    { load: async (...args) => { calls.push(['load', ...args]); return snapshot; } },
    { render: async (...args) => { calls.push(['render', ...args]); return Buffer.from('%PDF'); } },
    { record: async (...args) => { calls.push(['audit', ...args]); } },
  );
  const result = await service.export({ userId: 'u1' }, 'w1', 's1', 'r1', { paper: 'A3', layout: 'matrix' }, { correlationId: 'c1', requestId: 'q1' });
  assert.equal(result.buffer.toString(), '%PDF');
  assert.deepEqual(calls.map(([kind]) => kind), ['load', 'render', 'audit']);
  assert.deepEqual(calls[0].slice(1), ['w1', 's1', 'r1']);
  assert.equal(calls[1][2].paper, 'A3');
  assert.equal(calls[2][1].revisionVersion, 4);
});

test('schedule export rejects unsupported print options before reading tenant data', async () => {
  let loads = 0;
  const service = new ScheduleExportService({ load: async () => { loads++; return snapshot; } }, { render: async () => Buffer.from('%PDF') }, { record: async () => {} });
  await assert.rejects(service.export({ userId: 'u1' }, 'w1', 's1', 'r1', { paper: 'LETTER', layout: 'detail' }, { correlationId: 'c1', requestId: 'q1' }), /SCHEDULE_EXPORT_OPTIONS_INVALID/);
  assert.equal(loads, 0);
});

test('schedule export does not record audit when PDF rendering fails', async () => {
  let audits = 0;
  const service = new ScheduleExportService({ load: async () => snapshot }, { render: async () => { throw new Error('render failed'); } }, { record: async () => { audits++; } });
  await assert.rejects(service.export({ userId: 'u1' }, 'w1', 's1', 'r1', { paper: 'A4', layout: 'detail' }, { correlationId: 'c1', requestId: 'q1' }), /render failed/);
  assert.equal(audits, 0);
});

test('PDF export route requires the workspace schedule:export permission and accepts only supported options', () => {
  assert.deepEqual(Reflect.getMetadata(AUTHORIZATION_POLICY, ScheduleExportController.prototype.exportPdf), { kind: 'workspace', permission: 'schedule:export' });
  assert.equal(validateSync(Object.assign(new ScheduleExportQueryDto(), { paper: 'A3', layout: 'matrix' })).length, 0);
  assert.ok(validateSync(Object.assign(new ScheduleExportQueryDto(), { paper: 'LETTER', layout: 'matrix' })).length > 0);
  assert.ok(validateSync(Object.assign(new ScheduleExportQueryDto(), { paper: 'A4', layout: 'raw' })).length > 0);
  assert.equal(permissionsForRole('OWNER').includes('schedule:export'), true);
  assert.equal(permissionsForRole('SCHEDULER').includes('schedule:export'), true);
  assert.equal(permissionsForRole('VIEWER').includes('schedule:export'), false);
});
