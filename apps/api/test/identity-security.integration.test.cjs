const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { Test } = require('@nestjs/testing');
const { PrismaClient } = require('@prisma/client');
const { randomUUID } = require('node:crypto');
const { AppModule } = require('../dist/app.module');
const { IDENTITY_EMAIL_SENDER } = require('../dist/modules/identity/application/identity-email-sender.port');
const { hashToken } = require('../dist/modules/identity/domain/auth-token');
const { hashRateLimitSubject } = require('../dist/modules/identity/domain/auth-rate-limit');

const prisma = new PrismaClient();
const generatedEmails = [];
const emailSender = {
  async sendVerificationEmail(email, token) {
    generatedEmails.push({ purpose: 'verification', email, token });
  },
  async sendPasswordResetEmail(email, token) {
    generatedEmails.push({ purpose: 'password-reset', email, token });
  },
};
const testEmails = new Set();
const testRateSubjects = new Set([hashRateLimitSubject('ip:127.0.0.1')]);
let app;
let base;

function trackRateSubject(value) {
  testRateSubjects.add(hashRateLimitSubject(value));
}

async function request(path, method = 'GET', data, accessToken) {
  const response = await fetch(base + path, {
    method,
    headers: {
      ...(data ? { 'Content-Type': 'application/json' } : {}),
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
    },
    body: data ? JSON.stringify(data) : undefined,
    signal: AbortSignal.timeout(5000),
  });
  return { status: response.status, json: await response.json() };
}

async function registerAndVerify(email) {
  testEmails.add(email);
  trackRateSubject(email);
  const registration = await request('/auth/register', 'POST', { email, password: 'correct-horse-battery-staple!' });
  assert.equal(registration.status, 202);
  assert.equal('accessToken' in registration.json, false);
  const message = generatedEmails.findLast((item) => item.email === email && item.purpose === 'verification');
  assert.ok(message);
  trackRateSubject(hashToken(message.token));
  const verified = await request('/auth/verify-email', 'POST', { token: message.token });
  assert.equal(verified.status, 200);
  return message.token;
}

async function login(email, password = 'correct-horse-battery-staple!') {
  return request('/auth/login', 'POST', { email, password });
}

before(async () => {
  const databaseUrl = new URL(process.env.DATABASE_URL);
  assert.ok(['localhost', '127.0.0.1', '::1'].includes(databaseUrl.hostname), 'identity integration tests require a loopback PostgreSQL database');
  const testingModule = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(IDENTITY_EMAIL_SENDER)
    .useValue(emailSender)
    .compile();
  app = testingModule.createNestApplication();
  app.setGlobalPrefix('v1');
  await app.listen(0, '127.0.0.1');
  const address = app.getHttpServer().address();
  base = `http://127.0.0.1:${address.port}/v1`;
});

after(async () => {
  if (app) await app.close();
  if (testEmails.size > 0) {
    await prisma.user.deleteMany({ where: { email: { in: [...testEmails] } } });
  }
  if (testRateSubjects.size > 0) {
    await prisma.authRateLimitBucket.deleteMany({ where: { subjectHash: { in: [...testRateSubjects] } } });
  }
  await prisma.$disconnect();
});

test('registration requires email verification before login and verification tokens are one-use', async () => {
  const email = `verify-${randomUUID()}@example.test`;
  testEmails.add(email);
  trackRateSubject(email);
  const registration = await request('/auth/register', 'POST', { email, password: 'correct-horse-battery-staple!' });
  assert.equal(registration.status, 202);
  assert.equal('accessToken' in registration.json, false);
  assert.equal((await login(email)).status, 401);

  const message = generatedEmails.findLast((item) => item.email === email && item.purpose === 'verification');
  assert.ok(message);
  trackRateSubject(hashToken(message.token));
  const storedActionToken = await prisma.identityActionToken.findUnique({ where: { tokenHash: hashToken(message.token) } });
  assert.ok(storedActionToken);
  assert.notEqual(storedActionToken.tokenHash, message.token);
  assert.equal((await request('/auth/verify-email', 'POST', { token: message.token })).status, 200);
  assert.equal((await request('/auth/verify-email', 'POST', { token: message.token })).status, 401);
  const authenticated = await login(email);
  assert.equal(authenticated.status, 200);
  assert.match(authenticated.json.accessToken, /^[a-f0-9]{64}$/);
  assert.match(authenticated.json.refreshToken, /^[a-f0-9]{64}$/);
  const storedSession = await prisma.session.findUnique({ where: { tokenHash: hashToken(authenticated.json.accessToken) } });
  assert.ok(storedSession);
  assert.notEqual(storedSession.tokenHash, authenticated.json.accessToken);
  const storedRefresh = await prisma.refreshToken.findUnique({ where: { tokenHash: hashToken(authenticated.json.refreshToken) } });
  assert.ok(storedRefresh);
  assert.notEqual(storedRefresh.tokenHash, authenticated.json.refreshToken);
});

test('refresh rotation rejects a reused token and revokes the entire token family', async () => {
  const email = `rotate-${randomUUID()}@example.test`;
  await registerAndVerify(email);
  const firstLogin = await login(email);
  assert.equal(firstLogin.status, 200);

  trackRateSubject(hashToken(firstLogin.json.refreshToken));
  const rotated = await request('/auth/refresh', 'POST', { refreshToken: firstLogin.json.refreshToken });
  assert.equal(rotated.status, 200);
  assert.notEqual(rotated.json.refreshToken, firstLogin.json.refreshToken);
  assert.equal((await request('/auth/refresh', 'POST', { refreshToken: firstLogin.json.refreshToken })).status, 401);
  trackRateSubject(hashToken(rotated.json.refreshToken));
  assert.equal((await request('/workspaces', 'GET', undefined, rotated.json.accessToken)).status, 401);
});

test('expired access credentials and logged-out sessions cannot access protected endpoints', async () => {
  const email = `expiry-${randomUUID()}@example.test`;
  await registerAndVerify(email);
  const authenticated = await login(email);
  assert.equal(authenticated.status, 200);
  const session = await prisma.session.findUnique({ where: { tokenHash: await hashToken(authenticated.json.accessToken) } });
  assert.ok(session);
  await prisma.session.update({ where: { id: session.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
  assert.equal((await request('/workspaces', 'GET', undefined, authenticated.json.accessToken)).status, 401);

  const fresh = await login(email);
  assert.equal(fresh.status, 200);
  const response = await fetch(base + '/auth/logout', {
    method: 'POST',
    headers: { Authorization: `Bearer ${fresh.json.accessToken}` },
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(response.status, 200);
  assert.equal((await request('/workspaces', 'GET', undefined, fresh.json.accessToken)).status, 401);
});

test('password reset uses a one-use email token and revokes existing sessions', async () => {
  const email = `reset-${randomUUID()}@example.test`;
  await registerAndVerify(email);
  const authenticated = await login(email);
  assert.equal(authenticated.status, 200);
  assert.equal((await request('/auth/password/forgot', 'POST', { email })).status, 202);
  const message = generatedEmails.findLast((item) => item.email === email && item.purpose === 'password-reset');
  assert.ok(message);
  trackRateSubject(hashToken(message.token));
  const changed = await request('/auth/password/reset', 'POST', {
    token: message.token,
    password: 'new-and-secure-password-2026!',
  });
  assert.equal(changed.status, 200);
  assert.equal((await request('/auth/password/reset', 'POST', {
    token: message.token,
    password: 'another-password-2026!',
  })).status, 401);
  assert.equal((await login(email)).status, 401);
  assert.equal((await login(email, 'new-and-secure-password-2026!')).status, 200);
  const response = await fetch(base + '/workspaces', {
    headers: { Authorization: `Bearer ${authenticated.json.accessToken}` },
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(response.status, 401);
});

test('password reset requests do not reveal whether an account exists and are rate limited', async () => {
  const existingEmail = `known-${randomUUID()}@example.test`;
  await registerAndVerify(existingEmail);
  const existingResponse = await request('/auth/password/forgot', 'POST', { email: existingEmail });
  assert.equal(existingResponse.status, 202);

  const email = `unknown-${randomUUID()}@example.test`;
  trackRateSubject(email);
  const responses = [];
  for (let attempt = 0; attempt < 5; attempt++) {
    responses.push(await request('/auth/password/forgot', 'POST', { email }));
  }
  assert.ok(responses.every((response) => response.status === 202));
  assert.ok(responses.every((response) => JSON.stringify(response.json) === JSON.stringify(responses[0].json)));
  assert.deepEqual(responses[0], existingResponse);
  assert.equal((await request('/auth/password/forgot', 'POST', { email })).status, 429);
});
