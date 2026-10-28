const { test } = require('node:test');
const assert = require('node:assert/strict');
const { missingDashboardDefinitions } = require('../dist/modules/tenancy/domain/missing-dashboard-definitions');

test('dashboard reports only setup areas with no definitions', () => {
  assert.deepEqual(missingDashboardDefinitions({ departments: 1, employees: 0, shiftTypes: 2, rules: 0 }), [
    'employees', 'rules',
  ]);
});
