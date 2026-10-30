const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { Controller, Get } = require('@nestjs/common');
const { Test } = require('@nestjs/testing');
const { randomUUID } = require('node:crypto');
const { PrismaClient } = require('@prisma/client');
const { AppModule } = require('../dist/app.module');
const { IDENTITY_EMAIL_SENDER } = require('../dist/modules/identity/application/identity-email-sender.port');
const { OUTBOX_PUBLISHER } = require('../dist/modules/audit/application/outbox-publisher.port');
const { WORKSPACE_PERSISTENCE } = require('../dist/modules/tenancy/application/workspace-persistence.port');
const { Authenticated } = require('../dist/modules/tenancy/presentation/access.decorators');
const { configureApi } = require('../dist/shared/http/configure-api');

const prisma = new PrismaClient();
const generatedEmails = [];
const testEmails = [];
const correlationIds = [];
const publishedIds = [];
const deliveredEffects = new Set();
let publisherFailureEventId;
let shouldFailFirstPublish = true;
let app;
let base;

const emailSender = {
  async sendVerificationEmail(email, token) { generatedEmails.push({ email, token }); },
  async sendPasswordResetEmail(email, token) { generatedEmails.push({ email, token }); },
};

const publisher = {
  async publish(event) {
    publishedIds.push(event.eventId);
    deliveredEffects.add(event.eventId);
    if (event.eventId === publisherFailureEventId && shouldFailFirstPublish) {
      shouldFailFirstPublish = false;
      throw new Error('private transport details must never be logged');
    }
  },
};

class ErrorProbeController {
  fail() {
    throw new Error('private staff email user@example.test and secret payload');
  }
}
Controller('error-probe')(ErrorProbeController);
Get('fail')(ErrorProbeController.prototype, 'fail', Object.getOwnPropertyDescriptor(ErrorProbeController.prototype, 'fail'));
Authenticated()(ErrorProbeController.prototype, 'fail', Object.getOwnPropertyDescriptor(ErrorProbeController.prototype, 'fail'));

async function request(path, method = 'GET', token, data, correlationId) {
  const response = await fetch(base + path, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(data ? { 'Content-Type': 'application/json' } : {}),
      ...(correlationId ? { 'x-correlation-id': correlationId } : {}),
    },
    body: data ? JSON.stringify(data) : undefined,
    signal: AbortSignal.timeout(5000),
  });
  return { status: response.status, headers: response.headers, json: await response.json() };
}

async function createVerifiedUser(email) {
  testEmails.push(email);
  const credentials = { email, password: 'correct-horse-battery-staple!' };
  assert.equal((await request('/auth/register', 'POST', undefined, credentials)).status, 202);
  const verification = generatedEmails.findLast((message) => message.email === email);
  assert.ok(verification);
  assert.equal((await request('/auth/verify-email', 'POST', undefined, { token: verification.token })).status, 200);
  const login = await request('/auth/login', 'POST', undefined, credentials);
  assert.equal(login.status, 200);
  return login.json.accessToken;
}

before(async () => {
  const databaseUrl = new URL(process.env.DATABASE_URL);
  assert.ok(['localhost', '127.0.0.1', '::1'].includes(databaseUrl.hostname), 'audit/outbox integration tests require loopback PostgreSQL');
  const testingModule = await Test.createTestingModule({
    imports: [AppModule],
    controllers: [ErrorProbeController],
  })
    .overrideProvider(IDENTITY_EMAIL_SENDER)
    .useValue(emailSender)
    .overrideProvider(OUTBOX_PUBLISHER)
    .useValue(publisher)
    .compile();
  app = testingModule.createNestApplication();
  app.setGlobalPrefix('v1');
  configureApi(app);
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${app.getHttpServer().address().port}/v1`;
});

after(async () => {
  if (app) await app.close();
  if (correlationIds.length) {
    await prisma.auditEvent.deleteMany({ where: { correlationId: { in: correlationIds } } });
    await prisma.outboxEvent.deleteMany({ where: { correlationId: { in: correlationIds } } });
  }
  if (testEmails.length) {
    const users = await prisma.user.findMany({ where: { email: { in: testEmails } }, select: { id: true } });
    const workspaceIds = await prisma.workspaceMembership.findMany({
      where: { userId: { in: users.map((user) => user.id) } },
      select: { organizationId: true },
    });
    await prisma.workspaceMembership.deleteMany({ where: { userId: { in: users.map((user) => user.id) } } });
    await prisma.department.deleteMany({ where: { organizationId: { in: workspaceIds.map((membership) => membership.organizationId) } } });
    await prisma.organization.deleteMany({ where: { id: { in: workspaceIds.map((membership) => membership.organizationId) } } });
    await prisma.user.deleteMany({ where: { id: { in: users.map((user) => user.id) } } });
  }
  await prisma.$disconnect();
});

test('workspace creation commits audit and outbox together and relay retries idempotently', async () => {
  const correlationId = `f004-${randomUUID()}`;
  correlationIds.push(correlationId);
  const email = `audit-${randomUUID()}@example.test`;
  const token = await createVerifiedUser(email);
  const created = await request('/workspaces', 'POST', token, { hospitalName: 'Audit Test', unitName: 'Emergency' }, correlationId);
  assert.equal(created.status, 201);
  assert.equal(created.headers.get('x-correlation-id'), correlationId);

  const audit = await prisma.auditEvent.findFirst({ where: { correlationId } });
  const outbox = await prisma.outboxEvent.findFirst({ where: { correlationId } });
  assert.ok(audit);
  assert.ok(outbox);
  assert.equal(audit.actorId, (await prisma.user.findUniqueOrThrow({ where: { email }, select: { id: true } })).id);
  assert.equal(audit.action, 'workspace.created');
  assert.equal(audit.aggregateId, created.json.id);
  const defaultDepartment = await prisma.department.findFirstOrThrow({
    where: { organizationId: created.json.id }, select: { id: true },
  });
  const expectedPayload = { workspaceId: created.json.id, defaultDepartmentId: defaultDepartment.id };
  assert.deepEqual(audit.payload, expectedPayload);
  assert.equal(outbox.eventType, 'tenancy.workspace.created');
  assert.equal(outbox.eventId, audit.eventId);
  assert.deepEqual(outbox.payload, expectedPayload);
  assert.equal(JSON.stringify(audit.payload).includes(email), false);

  publisherFailureEventId = outbox.eventId;
  const processor = app.get('OUTBOX_PROCESSOR');
  const firstAttempt = await processor.runBatch(10, 'tenancy.workspace.created', created.json.id);
  assert.equal(firstAttempt.retried, 1);
  const afterFailure = await prisma.outboxEvent.findUniqueOrThrow({ where: { id: outbox.id } });
  assert.equal(afterFailure.status, 'PENDING');
  assert.equal(afterFailure.attempts, 1);
  assert.equal(afterFailure.lastErrorCode, 'OUTBOX_PUBLISH_FAILED');

  await prisma.outboxEvent.update({ where: { id: outbox.id }, data: { availableAt: new Date(Date.now() - 1000) } });
  const retry = await processor.runBatch(10, 'tenancy.workspace.created', created.json.id);
  assert.equal(retry.delivered, 1);
  assert.equal((await prisma.outboxEvent.findUniqueOrThrow({ where: { id: outbox.id } })).status, 'DELIVERED');
  assert.equal((await processor.runBatch(10, 'tenancy.workspace.created', created.json.id)).claimed, 0);
  assert.equal(publishedIds.filter((eventId) => eventId === outbox.eventId).length, 2);
  assert.equal(deliveredEffects.has(outbox.eventId), true);
  assert.equal(deliveredEffects.size, 1, 're-delivery with the same eventId must not repeat the consumer side effect');
});

test('outbox event ID conflict rolls back workspace and audit writes', async () => {
  const email = `rollback-${randomUUID()}@example.test`;
  await createVerifiedUser(email);
  const user = await prisma.user.findUniqueOrThrow({ where: { email }, select: { id: true } });
  const eventId = randomUUID();
  const correlationId = `rollback-${randomUUID()}`;
  correlationIds.push(correlationId);
  const persistence = app.get(WORKSPACE_PERSISTENCE);
  await prisma.outboxEvent.create({
    data: {
      eventId,
      organizationId: null,
      aggregateType: 'Workspace',
      aggregateId: randomUUID(),
      eventType: 'test.reserved',
      payload: {},
      correlationId,
      requestId: randomUUID(),
    },
  });

  await assert.rejects(persistence.createForOwner(user.id, 'Should Roll Back', 'Unit', {
    actorId: user.id,
    correlationId,
    requestId: randomUUID(),
    eventId,
  }));
  assert.equal(await prisma.organization.count({ where: { name: 'Should Roll Back' } }), 0);
  assert.equal(await prisma.auditEvent.count({ where: { correlationId } }), 0);
  assert.equal(await prisma.outboxEvent.count({ where: { eventId } }), 1);
});

test('API validation errors include correlation ID and internal exceptions hide sensitive messages', async () => {
  const correlationId = `validation-${randomUUID()}`;
  const email = `errors-${randomUUID()}@example.test`;
  const token = await createVerifiedUser(email);
  const invalid = await request('/workspaces', 'POST', token, {
    hospitalName: 'Valid name',
    unitName: 'Valid unit',
    organizationId: 'forged-tenant',
  }, correlationId);
  assert.equal(invalid.status, 400);
  assert.equal(invalid.headers.get('x-correlation-id'), correlationId);
  assert.equal(invalid.json.correlationId, correlationId);
  assert.equal(invalid.json.code, 'VALIDATION_FAILED');
  assert.equal(JSON.stringify(invalid.json).includes('forged-tenant'), false);

  const internal = await request('/error-probe/fail', 'GET', token);
  assert.equal(internal.status, 500);
  assert.equal(internal.json.code, 'INTERNAL_SERVER_ERROR');
  assert.equal(JSON.stringify(internal.json).includes('user@example.test'), false);
  assert.equal(JSON.stringify(internal.json).includes('secret payload'), false);
  assert.ok(internal.json.correlationId);
});
