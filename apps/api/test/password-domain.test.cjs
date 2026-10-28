const { test } = require('node:test');
const assert = require('node:assert/strict');
const { hashPassword, verifyPassword } = require('../dist/modules/identity/domain/password');

test('password hash is salted and non-deterministic', async () => {
  const first = await hashPassword('correct horse battery staple');
  const second = await hashPassword('correct horse battery staple');
  assert.notEqual(first, second);
  assert.equal(first.includes('correct horse battery staple'), false);
  assert.equal(await verifyPassword('correct horse battery staple', first), true);
  assert.equal(await verifyPassword('wrong password', first), false);
});
test('malformed password hash fails closed', async () => {
  assert.equal(await verifyPassword('something', 'bad'), false);
});
