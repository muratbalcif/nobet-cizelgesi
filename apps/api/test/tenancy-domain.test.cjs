const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mayAccess } = require('../dist/modules/tenancy/domain/access-policy');
const owner = { userId:'u1', workspaceId:'w1', role:'OWNER', active:true };
const scheduler = { ...owner, role:'SCHEDULER' };
test('owner can publish own workspace roster', () => assert.equal(mayAccess(owner,'w1','schedule:publish'),true));
test('cross-workspace access denied despite matching hospital display name', () => assert.equal(mayAccess(owner,'w2','schedule:read'),false));
test('ordinary scheduler may not publish', () => assert.equal(mayAccess(scheduler,'w1','schedule:publish'),false));
test('inactive or missing membership denied', () => {
  assert.equal(mayAccess({...owner,active:false},'w1','schedule:read'),false);
  assert.equal(mayAccess(null,'w1','schedule:read'),false);
});
