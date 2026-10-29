const { test } = require('node:test');
const assert = require('node:assert/strict');
const { validateRulesV1, RULE_CATALOG, HARD_RULE_CODES, SOFT_OBJECTIVE_CODES } = require('../dist/modules/policies/domain/rule-catalog');
const sample = () => ({ schemaVersion:1, minimumRestMinutes:660,
  maximumMinutesPerWeek:null, maximumConsecutiveDays:null, allowUnverifiedExternalStaff:false,
  fairness:{ totalShiftWeight:1, nightWeight:3, weekendWeight:3, holidayWeight:4, historyWeight:2, preferenceWeight:5 }});

test('typed policy is validated and immutable in domain', () => {
  const rule = validateRulesV1(sample());
  assert.equal(rule.minimumRestMinutes,660);
  assert.equal(Object.isFrozen(rule),true);
  assert.equal(Object.isFrozen(rule.fairness),true);
  assert.equal(RULE_CATALOG.MINIMUM_REST.kind, 'HARD');
  assert.equal(RULE_CATALOG.NIGHT_BALANCE.kind, 'SOFT');
  assert.ok(HARD_RULE_CODES.includes('APPROVED_LEAVE'));
  assert.ok(SOFT_OBJECTIVE_CODES.includes('STAFF_PREFERENCE'));
});
test('unknown policy and invalid values fail closed', () => {
  assert.throws(()=>validateRulesV1({...sample(), secretOverride:true}),/UNKNOWN_RULE/);
  assert.throws(()=>validateRulesV1({...sample(), minimumRestMinutes:-1}),/INVALID_MINIMUM_REST/);
  assert.throws(()=>validateRulesV1({...sample(), schemaVersion:2}),/UNSUPPORTED_RULE_SCHEMA/);
  assert.throws(()=>validateRulesV1({...sample(), fairness:{...sample().fairness, nightWeight:1.5}}),/INVALID_FAIRNESS/);
});
