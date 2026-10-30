const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const migration=readFileSync(join(__dirname,'../prisma/migrations/20261030230000_gp_04_rule_profile_versions/migration.sql'),'utf8');

test('GP04 additive migration cannot modify existing healthcare rules or published revisions',()=>{
  assert.match(migration,/CREATE TABLE "RuleProfileVersion"/);
  assert.match(migration,/CREATE TABLE "WorkspaceRuleProfile"/);
  assert.match(migration,/UNIQUE INDEX "RuleProfileVersion_profileId_version_key"/);
  assert.match(migration,/FOREIGN KEY \("profileId", "organizationId"\)/);
  assert.match(migration,/BEFORE UPDATE ON "RuleProfileVersion"/);
  assert.doesNotMatch(migration,/ALTER TABLE "RuleSetVersion"|UPDATE "RuleSetVersion"|UPDATE "ScheduleRevision"/);
  assert.doesNotMatch(migration,/\bDROP TABLE|\bTRUNCATE/i);
});

const { validateGenericRuleProfileV3, checksumGenericRuleProfileV3, verifyGenericRuleProfileV3 } =
  require('../dist/modules/policies/domain/generic-rule-profile-v3');
const { RULE_TEMPLATES_V1, availableRuleTemplates, resolveRuleTemplate } =
  require('../dist/modules/policies/domain/industry-rule-templates');

test('six immutable sector templates have stable canonical fingerprints and strict input',()=>{
  assert.equal(RULE_TEMPLATES_V1.length,6);
  for(const template of RULE_TEMPLATES_V1) {
    assert.equal(template.version,1);
    assert.equal(template.checksum,checksumGenericRuleProfileV3(template.snapshot));
    assert.deepEqual(verifyGenericRuleProfileV3({schemaVersion:3,checksum:template.checksum,snapshot:template.snapshot}),template.snapshot);
    assert.deepEqual(availableRuleTemplates(template.industryCode),[template]);
    assert.equal(resolveRuleTemplate(template.industryCode,template.code,template.version),template);
    assert.ok(Object.isFrozen(template));
  }
  assert.equal(resolveRuleTemplate('SECURITY','BALANCED',2),undefined);
  assert.equal(resolveRuleTemplate('SECURITY','HEALTHCARE',1),undefined);
});

test('generic profile rejects unknown constraints, duplicate skills, invalid range or mutated checksum',()=>{
  const valid=RULE_TEMPLATES_V1[0].snapshot;
  assert.throws(()=>validateGenericRuleProfileV3({...valid,allowUnsafe:true}),/FIELDS_INVALID/);
  assert.throws(()=>validateGenericRuleProfileV3({...valid,minimumRestMinutes:-1}),/RANGE_INVALID/);
  assert.throws(()=>validateGenericRuleProfileV3({...valid,requiredQualifications:[
    {jobCategoryCode:'NURSE',skillCode:'ICU'},{jobCategoryCode:'NURSE',skillCode:'ICU'},
  ]}),/DUPLICATE/);
  assert.throws(()=>verifyGenericRuleProfileV3({
    schemaVersion:3,checksum:'a'.repeat(64),snapshot:valid,
  }),/CHECKSUM_INVALID/);
});

test('legacy rule set v1/v2 serializer is independent from generic rule templates',()=>{
  const {checksumRuleSetSnapshot,validateRuleSetSnapshot} = require('../dist/modules/policies/domain/rule-set-policy');
  const old={minimumRestMinutes:660,maximumWorkMinutesPerRolling7Days:2880,maximumConsecutiveShiftDays:6,
    fairnessWeights:{weekend:35,night:35,holiday:20,preference:10},requiredQualifications:[]};
  const checksum=checksumRuleSetSnapshot(validateRuleSetSnapshot(old,2),2);
  assert.equal(checksum.length,64);
  assert.notEqual(checksum,checksumGenericRuleProfileV3(RULE_TEMPLATES_V1[1].snapshot));
});
