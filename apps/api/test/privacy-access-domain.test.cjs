const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mayAccess, permissionsForRole } = require('../dist/modules/tenancy/domain/access-policy');

// Synthetic identifiers only. These tests do not connect to a real database.
const owner = { userId: 'synthetic-owner', workspaceId: 'synthetic-tenant-a', role: 'OWNER', active: true };
const scheduler = { ...owner, role: 'SCHEDULER' };
const viewer = { ...owner, role: 'VIEWER' };

test('F4-09: tenant identity and active membership are mandatory for every permission', () => {
  for (const role of ['OWNER', 'SCHEDULER', 'VIEWER']) {
    const member = { ...owner, role };
    for (const permission of permissionsForRole(role)) {
      assert.equal(mayAccess(member, 'synthetic-tenant-b', permission), false, role + ': foreign tenant');
      assert.equal(mayAccess({ ...member, active: false }, member.workspaceId, permission), false, role + ': inactive');
      assert.equal(mayAccess(null, member.workspaceId, permission), false, 'unauthenticated');
      assert.equal(mayAccess(member, '', permission), false, 'missing tenant');
    }
  }
});

test('F4-09: viewer cannot export, modify staff or access temporary staffing writes', () => {
  for (const permission of ['staff:manage', 'schedule:edit', 'schedule:generate', 'schedule:publish', 'schedule:export', 'workspace:manage']) {
    assert.equal(mayAccess(viewer, viewer.workspaceId, permission), false, permission);
  }
  assert.equal(mayAccess(viewer, viewer.workspaceId, 'schedule:read'), true);
});

test('F4-09: scheduler cannot publish or administer workspace but can export', () => {
  assert.equal(mayAccess(scheduler, scheduler.workspaceId, 'schedule:publish'), false);
  assert.equal(mayAccess(scheduler, scheduler.workspaceId, 'workspace:manage'), false);
  assert.equal(mayAccess(scheduler, scheduler.workspaceId, 'schedule:export'), true);
  assert.equal(mayAccess(owner, owner.workspaceId, 'schedule:publish'), true);
});
