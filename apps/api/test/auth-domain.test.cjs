const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createOpaqueToken, hashToken, isUnexpired } = require('../dist/modules/identity/domain/auth-token');
const { hashRateLimitKey, hashRateLimitSubject } = require('../dist/modules/identity/domain/auth-rate-limit');

test('opaque authentication tokens have high-entropy wire values and only stable digests are stored', () => {
  const first = createOpaqueToken();
  const second = createOpaqueToken();
  assert.match(first, /^[a-f0-9]{64}$/);
  assert.notEqual(first, second);
  assert.equal(hashToken(first), hashToken(first));
  assert.notEqual(hashToken(first), first);
});

test('session expiration is exclusive at its deadline', () => {
  const now = new Date('2026-10-29T12:00:00.000Z');
  assert.equal(isUnexpired(new Date('2026-10-29T12:00:01.000Z'), now), true);
  assert.equal(isUnexpired(now, now), false);
  assert.equal(isUnexpired(new Date('2026-10-29T11:59:59.000Z'), now), false);
});

test('rate-limit identities are one-way and scoped by route and client address', () => {
  const email = ' Test.User@example.test ';
  const subject = hashRateLimitSubject(email);
  assert.match(subject, /^[a-f0-9]{64}$/);
  assert.equal(subject, hashRateLimitSubject('test.user@example.test'));
  assert.notEqual(subject, email);
  assert.notEqual(hashRateLimitKey('login', email, '127.0.0.1'), hashRateLimitKey('login', email, '127.0.0.2'));
  assert.notEqual(hashRateLimitKey('login', email, '127.0.0.1'), hashRateLimitKey('register', email, '127.0.0.1'));
});
