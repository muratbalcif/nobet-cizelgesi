const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');

test('healthcare pilot profiles are synthetic, distinct, locally reviewed and tenant-isolated by design', () => {
  const fixture = JSON.parse(readFileSync(resolve(__dirname, 'fixtures/healthcare-pilot-profiles.json'), 'utf8'));
  assert.equal(fixture.syntheticOnly, true);
  assert.equal(fixture.complianceStatus, 'LOCAL_REVIEW_REQUIRED');
  assert.equal(fixture.profiles.length, 2);
  const [publicHospital, privateHospital] = fixture.profiles;
  assert.equal(publicHospital.hospitalName, privateHospital.hospitalName);
  assert.notEqual(publicHospital.unitName, privateHospital.unitName);
  assert.notEqual(publicHospital.id, privateHospital.id);
  for (const profile of fixture.profiles) {
    assert.equal(profile.syntheticOnly, true);
    assert.equal(profile.legalComplianceClaim, false);
    assert.ok(profile.staffCount >= 3);
    assert.ok(profile.policy.minimumRestMinutes > 0);
    assert.ok(profile.coverage.weekend && profile.coverage.holiday && profile.coverage.night);
  }
});
