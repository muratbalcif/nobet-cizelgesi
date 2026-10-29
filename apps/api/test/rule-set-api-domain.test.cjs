const { test } = require('node:test');
const assert = require('node:assert/strict');
require('reflect-metadata');
const { plainToInstance } = require('class-transformer');
const { validateSync } = require('class-validator');
const { AUTHORIZATION_POLICY } = require('../dist/modules/tenancy/presentation/access.decorators');
const { RuleSetController } = require('../dist/modules/policies/presentation/rule-set.controller');
const { CreateRuleSetVersionDto } = require('../dist/modules/policies/presentation/rule-set.dto');
const { RuleSetService } = require('../dist/modules/policies/application/rule-set.service');

const valid = {
  minimumRestMinutes: 660,
  maximumWorkMinutesPerRolling7Days: 2880,
  maximumConsecutiveShiftDays: 6,
  fairnessWeights: { weekend: 60, night: 40, holiday: 20, preference: 10 },
  requiredQualifications: [{ profession: 'NURSE', skillCode: 'ICU' }],
};

function errors(value) {
  return validateSync(plainToInstance(CreateRuleSetVersionDto, value), { whitelist: true, forbidNonWhitelisted: true, forbidUnknownValues: true });
}

test('rule version DTO validates nested policy and rejects unknown tenant or compliance claims', () => {
  assert.equal(errors(valid).length, 0);
  assert.ok(errors({ ...valid, organizationId: 'another-tenant' }).length > 0);
  assert.ok(errors({ ...valid, legallyCompliant: true }).length > 0);
  assert.ok(errors({ ...valid, fairnessWeights: { ...valid.fairnessWeights, preference: 101 } }).length > 0);
  assert.ok(errors({ ...valid, requiredQualifications: [{ profession: 'NURSE', skillCode: 'bad<script>' }] }).length > 0);
  assert.equal(errors({ ...valid, requiredQualifications: [{ profession: 'NURSE', skillCode: 'Yoğun bakım' }] }).length, 0);
});

test('policy reads require schedule:read and version saves require schedule:edit', () => {
  const meta = (method) => Reflect.getMetadata(AUTHORIZATION_POLICY, RuleSetController.prototype[method]);
  assert.deepEqual(meta('current'), { kind: 'workspace', permission: 'schedule:read' });
  assert.deepEqual(meta('history'), { kind: 'workspace', permission: 'schedule:read' });
  assert.deepEqual(meta('createVersion'), { kind: 'workspace', permission: 'schedule:edit' });
  assert.equal(RuleSetController.prototype.updateVersion, undefined);
  assert.equal(RuleSetController.prototype.deleteVersion, undefined);
});

test('application rejects invalid snapshots before persistence and normalizes before saving', async () => {
  let saved;
  const persistence = {
    createVersion: async (_organizationId, schemaVersion, snapshot, checksum, actorId, audit) => { saved = { schemaVersion, snapshot, checksum, actorId, audit }; return saved; },
  };
  const service = new RuleSetService(persistence);
  const actor = { userId: 'actor-id' };
  const request = { requestId: 'request-id', correlationId: 'correlation-id' };
  assert.throws(() => service.createVersion(actor, 'organization-id', { ...valid, minimumRestMinutes: -1 }, request), /RULE_SET_MINIMUM_REST_INVALID/);
  assert.equal(saved, undefined);
  await service.createVersion(actor, 'organization-id', { ...valid, requiredQualifications: [{ profession: 'NURSE', skillCode: ' icu ' }] }, request);
  assert.equal(saved.snapshot.requiredQualifications[0].skillCode, 'ICU');
  assert.equal(saved.actorId, actor.userId);
  assert.equal(saved.schemaVersion, 2);
  assert.match(saved.checksum, /^[a-f0-9]{64}$/);
  assert.equal(saved.audit.requestId, request.requestId);
});
