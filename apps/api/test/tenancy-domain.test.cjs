const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mayAccess } = require('../dist/modules/tenancy/domain/access-policy');
const owner = { userId:'u1', workspaceId:'w1', role:'OWNER', active:true };
const scheduler = { ...owner, role:'SCHEDULER' };
test('owner can manage, edit, publish and export own workspace roster', () => {
  assert.equal(mayAccess(owner, 'w1', 'workspace:manage'), true);
  assert.equal(mayAccess(owner, 'w1', 'schedule:edit'), true);
  assert.equal(mayAccess(owner, 'w1', 'schedule:publish'), true);
  assert.equal(mayAccess(owner, 'w1', 'schedule:export'), true);
});
test('cross-workspace access denied despite matching hospital display name', () => assert.equal(mayAccess(owner,'w2','schedule:read'),false));
test('ordinary scheduler may not publish', () => assert.equal(mayAccess(scheduler,'w1','schedule:publish'),false));
test('scheduler may edit and export but cannot manage workspace or publish', () => {
  assert.equal(mayAccess(scheduler, 'w1', 'schedule:edit'), true);
  assert.equal(mayAccess(scheduler, 'w1', 'schedule:export'), true);
  assert.equal(mayAccess(scheduler, 'w1', 'workspace:manage'), false);
});
test('viewer is read-only and cannot edit or export', () => {
  const viewer = { ...owner, role: 'VIEWER' };
  assert.equal(mayAccess(viewer, 'w1', 'schedule:read'), true);
  assert.equal(mayAccess(viewer, 'w1', 'schedule:edit'), false);
  assert.equal(mayAccess(viewer, 'w1', 'schedule:export'), false);
});
test('inactive or missing membership denied', () => {
  assert.equal(mayAccess({...owner,active:false},'w1','schedule:read'),false);
  assert.equal(mayAccess(null,'w1','schedule:read'),false);
});
