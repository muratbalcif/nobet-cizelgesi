const { test } = require('node:test');
const assert = require('node:assert/strict');
const { IdentityService } = require('../dist/modules/identity/application/identity.service');
const { PrismaIdentityPersistence } = require('../dist/modules/identity/infrastructure/prisma-identity-persistence');

function makeIdentityService({ verified = true, email = 'NURSE@example.test' } = {}) {
  const calls = { linked: [], sessions: [] };
  const store = {
    async consumeRateLimitBucket() { return 1; },
    async linkOrCreateFirebaseUser(uid, normalizedEmail, verifiedAt) {
      calls.linked.push({ uid, email: normalizedEmail, verifiedAt });
      return { id: 'user-local-id' };
    },
    async createSessionPair(...args) { calls.sessions.push(args); },
  };
  const verifier = {
    async verify(token) {
      assert.equal(token, 'firebase-id-token'.padEnd(120, 'x'));
      return { uid: 'firebase-uid-123', email, emailVerified: verified };
    },
  };
  return {
    calls,
    service: new IdentityService(store, {}, verifier),
  };
}

test('Firebase session requires verified email and creates only the existing opaque API session', async () => {
  const { service, calls } = makeIdentityService();
  const response = await service.firebaseSession({ idToken: 'firebase-id-token'.padEnd(120, 'x') }, '127.0.0.1');
  assert.equal(calls.linked.length, 1);
  assert.deepEqual(calls.linked[0], {
    uid: 'firebase-uid-123',
    email: 'nurse@example.test',
    verifiedAt: calls.linked[0].verifiedAt,
  });
  assert.ok(calls.linked[0].verifiedAt instanceof Date);
  assert.equal(calls.sessions.length, 1);
  assert.equal(calls.sessions[0][0], 'user-local-id');
  assert.match(response.accessToken, /^[a-f0-9]{64}$/);
  assert.match(response.refreshToken, /^[a-f0-9]{64}$/);
});

test('Firebase session denies unverified email without creating a user session', async () => {
  const { service, calls } = makeIdentityService({ verified: false });
  await assert.rejects(
    service.firebaseSession({ idToken: 'firebase-id-token'.padEnd(120, 'x') }, '127.0.0.1'),
    (error) => error.getStatus() === 401 && error.message === 'EMAIL_VERIFICATION_REQUIRED',
  );
  assert.equal(calls.linked.length, 0);
  assert.equal(calls.sessions.length, 0);
});

test('Firebase session rejects malformed ID tokens before invoking verification', async () => {
  const { service, calls } = makeIdentityService();
  await assert.rejects(
    service.firebaseSession({ idToken: 'short' }, '127.0.0.1'),
    (error) => error.getStatus() === 400 && error.message === 'FIREBASE_TOKEN_INVALID',
  );
  assert.equal(calls.linked.length, 0);
  assert.equal(calls.sessions.length, 0);
});

test('Firebase identity links a matching verified legacy account without replacing its password', async () => {
  let update;
  const tx = {
    user: {
      async findUnique({ where }) {
        if ('firebaseUid' in where) return null;
        return { id: 'legacy-user', firebaseUid: null };
      },
      async updateMany(args) { update = args; return { count: 1 }; },
    },
  };
  const persistence = new PrismaIdentityPersistence({ $transaction: (callback) => callback(tx) });
  const result = await persistence.linkOrCreateFirebaseUser('firebase-uid', 'verified@example.test', new Date('2026-10-31T00:00:00Z'));
  assert.deepEqual(result, { id: 'legacy-user' });
  assert.deepEqual(update.where, { id: 'legacy-user', firebaseUid: null });
  assert.deepEqual(update.data, {
    firebaseUid: 'firebase-uid',
    emailVerifiedAt: new Date('2026-10-31T00:00:00Z'),
  });
});

test('Firebase-native account stores no local password hash', async () => {
  let create;
  const tx = {
    user: {
      async findUnique() { return null; },
      async create(args) { create = args; return { id: 'firebase-user' }; },
    },
  };
  const persistence = new PrismaIdentityPersistence({ $transaction: (callback) => callback(tx) });
  const result = await persistence.linkOrCreateFirebaseUser('firebase-uid', 'new@example.test', new Date());
  assert.deepEqual(result, { id: 'firebase-user' });
  assert.equal(create.data.passwordHash, null);
  assert.equal(create.data.firebaseUid, 'firebase-uid');
});

test('Firebase identity cannot take over an email already linked to another Firebase UID', async () => {
  const tx = {
    user: {
      async findUnique({ where }) {
        if ('firebaseUid' in where) return null;
        return { id: 'linked-user', firebaseUid: 'different-firebase-uid' };
      },
    },
  };
  const persistence = new PrismaIdentityPersistence({ $transaction: (callback) => callback(tx) });
  await assert.rejects(
    persistence.linkOrCreateFirebaseUser('firebase-uid', 'verified@example.test', new Date()),
    (error) => error.getStatus() === 409 && error.message === 'IDENTITY_ALREADY_LINKED',
  );
});
