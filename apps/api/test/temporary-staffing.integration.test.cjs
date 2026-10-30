const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { Test } = require('@nestjs/testing');
const { randomUUID } = require('node:crypto');
const { PrismaClient } = require('@prisma/client');
const { AppModule } = require('../dist/app.module');
const { IDENTITY_EMAIL_SENDER } = require('../dist/modules/identity/application/identity-email-sender.port');
const { AUDIT_OUTBOX_WRITER } = require('../dist/modules/audit/application/audit-outbox.port');
const { PrismaAuditOutboxWriter } = require('../dist/modules/audit/infrastructure/prisma-audit-outbox-writer');
const { configureApi } = require('../dist/shared/http/configure-api');
const { hashRateLimitSubject } = require('../dist/modules/identity/domain/auth-rate-limit');

const prisma = new PrismaClient();
const generatedEmails = [];
const testEmails = new Set();
const failAuditActions = new Set();
const realAuditWriter = new PrismaAuditOutboxWriter();
let app;
let base;

const emailSender = {
  async sendVerificationEmail(email, token) { generatedEmails.push({ email, token }); },
  async sendPasswordResetEmail() {},
};
const auditWriter = {
  async append(tx, record) {
    if (failAuditActions.has(record.action)) throw new Error('Injected audit failure');
    await realAuditWriter.append(tx, record);
  },
  async appendMany(tx, records) {
    if (records.some((record) => failAuditActions.has(record.action))) throw new Error('Injected audit failure');
    await realAuditWriter.appendMany(tx, records);
  },
};

async function request(path, method = 'GET', token, data) {
  const response = await fetch(base + path, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(data === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    body: data === undefined ? undefined : JSON.stringify(data),
    signal: AbortSignal.timeout(5000),
  });
  return { status: response.status, headers: response.headers, json: await response.json() };
}

async function createVerifiedUser(email) {
  testEmails.add(email);
  const credentials = { email, password: 'correct-horse-battery-staple!' };
  assert.equal((await request('/auth/register', 'POST', undefined, credentials)).status, 202);
  const verification = generatedEmails.findLast((message) => message.email === email);
  assert.ok(verification);
  assert.equal((await request('/auth/verify-email', 'POST', undefined, { token: verification.token })).status, 200);
  const login = await request('/auth/login', 'POST', undefined, credentials);
  assert.equal(login.status, 200);
  return login.json.accessToken;
}

async function createWorkspace(token, unitName) {
  const response = await request('/workspaces', 'POST', token, { hospitalName: 'Shared Label Hospital', unitName });
  assert.equal(response.status, 201);
  return response.json.id;
}

const period = { sourceUnitLabel: 'Yoğun Bakım B', startsAt: '2026-11-01T08:00:00+03:00', endsAt: '2026-11-01T16:00:00+03:00', reason: 'EMERGENCY_COVER' };

before(async () => {
  const databaseUrl = new URL(process.env.DATABASE_URL);
  assert.ok(['localhost', '127.0.0.1', '::1'].includes(databaseUrl.hostname), 'temporary staffing integration tests require loopback PostgreSQL');
  const testingModule = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(IDENTITY_EMAIL_SENDER).useValue(emailSender)
    .overrideProvider(AUDIT_OUTBOX_WRITER).useValue(auditWriter)
    .compile();
  app = testingModule.createNestApplication();
  app.setGlobalPrefix('v1');
  configureApi(app);
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${app.getHttpServer().address().port}/v1`;
});

after(async () => {
  if (app) await app.close();
  const users = testEmails.size
    ? await prisma.user.findMany({ where: { email: { in: [...testEmails] } }, select: { id: true } })
    : [];
  const userIds = users.map(({ id }) => id);
  const workspaceIds = userIds.length
    ? (await prisma.workspaceMembership.findMany({ where: { userId: { in: userIds } }, select: { organizationId: true } })).map(({ organizationId }) => organizationId)
    : [];
  if (workspaceIds.length) {
    await prisma.temporaryStaffingRequest.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.externalPerson.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.availability.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.leaveRequest.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.employeeSkill.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.assignment.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.shiftInstance.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.schedule.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.shiftNeedRule.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.workspaceHoliday.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.shiftType.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.ruleConfiguration.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.employee.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.department.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.auditEvent.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.outboxEvent.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.workspaceMembership.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.department.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.organization.deleteMany({ where: { id: { in: workspaceIds } } });
    await prisma.session.deleteMany({ where: { userId: { in: userIds } } });
  }
  if (userIds.length) await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  if (testEmails.size) {
    await prisma.authRateLimitBucket.deleteMany({ where: { subjectHash: { in: [...testEmails].map(hashRateLimitSubject).concat(hashRateLimitSubject('ip:127.0.0.1')) } } });
  }
  await prisma.$disconnect();
});

test('temporary staffing requests are destination-scoped, manually confirmed, and audited transactionally', async () => {
  const suffix = randomUUID();
  const managerAEmail = `temp-manager-a-${suffix}@example.test`;
  const managerBEmail = `temp-manager-b-${suffix}@example.test`;
  const viewerEmail = `temp-viewer-${suffix}@example.test`;
  const managerAToken = await createVerifiedUser(managerAEmail);
  const managerBToken = await createVerifiedUser(managerBEmail);
  const viewerToken = await createVerifiedUser(viewerEmail);
  const managerAUser = await prisma.user.findUniqueOrThrow({ where: { email: managerAEmail }, select: { id: true } });
  const workspaceA = await createWorkspace(managerAToken, 'Emergency Unit');
  const workspaceB = await createWorkspace(managerBToken, 'Emergency Unit');
  const viewer = await prisma.user.findUniqueOrThrow({ where: { email: viewerEmail }, select: { id: true } });
  await prisma.workspaceMembership.create({ data: { userId: viewer.id, organizationId: workspaceA, role: 'VIEWER' } });
  const sourceEmployee = await prisma.employee.create({ data: { organizationId: workspaceB, fullName: 'Aylin Dış', profession: 'NURSE' } });
  assert.ok(sourceEmployee);
  const routeA = `/workspaces/${workspaceA}/temporary-staffing`;
  const routeB = `/workspaces/${workspaceB}/temporary-staffing`;

  assert.equal((await request(`${routeA}/people`, 'GET')).status, 401);
  assert.equal((await request(`${routeB}/people`, 'GET', managerAToken)).status, 403);
  const forgedSource = await request(`${routeA}/people`, 'POST', managerAToken, { displayName: 'Aylin Dış', ...period, sourceWorkspaceId: workspaceB, sourceEmployeeId: sourceEmployee.id });
  assert.equal(forgedSource.status, 400);
  assert.equal((await request(`${routeA}/people`, 'POST', managerAToken, { displayName: 'Aylin Dış', ...period, startsAt: '2026-11-01T08:00:00' })).status, 400);

  const created = await request(`${routeA}/people`, 'POST', managerAToken, { displayName: 'Aylin Dış', ...period });
  assert.equal(created.status, 201);
  assert.equal(created.json.displayName, 'Aylin Dış');
  assert.equal(created.json.requests.length, 1);
  const personId = created.json.id;
  const firstRequest = created.json.requests[0];
  assert.equal(firstRequest.status, 'UNVERIFIED_EXTERNAL');
  assert.equal(firstRequest.sourceUnitLabel, 'Yoğun Bakım B');
  assert.match(firstRequest.verificationWarning, /UNVERIFIED_EXTERNAL/);
  assert.match(firstRequest.verificationWarning, /kaynak birim/);
  assert.equal(JSON.stringify(created.json).includes(workspaceB), false);
  assert.equal(JSON.stringify(created.json).includes(sourceEmployee.id), false);
  assert.equal((await request(`${routeA}/people`, 'GET', viewerToken)).status, 200);
  assert.equal((await request(`${routeA}/people`, 'POST', viewerToken, { displayName: 'Başka Kişi', ...period })).status, 403);

  const secondRequest = await request(`${routeA}/people/${personId}/requests`, 'POST', managerAToken, { ...period, startsAt: '2026-11-02T08:00:00+03:00', endsAt: '2026-11-02T16:00:00+03:00' });
  assert.equal(secondRequest.status, 201);
  assert.equal(secondRequest.json.status, 'UNVERIFIED_EXTERNAL');
  const confirmed = await request(`${routeA}/requests/${firstRequest.id}/confirm`, 'POST', managerAToken);
  assert.equal(confirmed.status, 200);
  assert.equal(confirmed.json.status, 'MANUALLY_CONFIRMED');
  assert.ok(confirmed.json.manuallyConfirmedAt);
  assert.equal(confirmed.json.manuallyConfirmedBy, managerAUser.id);
  assert.match(confirmed.json.verificationWarning, /kaynak birim/);
  assert.equal((await request(`${routeA}/requests/${firstRequest.id}/confirm`, 'POST', managerAToken)).status, 409);
  const cancelled = await request(`${routeA}/requests/${secondRequest.json.id}/cancel`, 'POST', managerAToken);
  assert.equal(cancelled.status, 200);
  assert.equal(cancelled.json.status, 'CANCELLED');
  assert.equal(await prisma.temporaryStaffingRequest.count({ where: { id: secondRequest.json.id, organizationId: workspaceA } }), 1);

  const foreignPerson = await request(`${routeB}/people`, 'POST', managerBToken, { displayName: 'Aylin Dış', ...period });
  assert.equal(foreignPerson.status, 201);
  assert.equal((await request(`${routeA}/people/${foreignPerson.json.id}/requests`, 'POST', managerAToken, period)).status, 404);
  assert.equal((await request(`${routeA}/requests/${foreignPerson.json.requests[0].id}/confirm`, 'POST', managerAToken)).status, 404);
  assert.equal((await request(`${routeA}/requests/${foreignPerson.json.requests[0].id}/cancel`, 'POST', managerAToken)).status, 404);
  const listA = await request(`${routeA}/people`, 'GET', managerAToken);
  const listB = await request(`${routeB}/people`, 'GET', managerBToken);
  assert.deepEqual(listA.json.items.map(({ id }) => id), [personId]);
  assert.deepEqual(listB.json.items.map(({ id }) => id), [foreignPerson.json.id]);

  const audit = await prisma.auditEvent.findMany({ where: { organizationId: workspaceA, aggregateId: { in: [personId, firstRequest.id, secondRequest.json.id] } }, select: { eventId: true, action: true, aggregateId: true, payload: true } });
  assert.deepEqual(audit.map(({ action }) => action).sort(), [
    'temporary-staffing.person.created', 'temporary-staffing.request.cancelled', 'temporary-staffing.request.confirmed', 'temporary-staffing.request.created', 'temporary-staffing.request.created',
  ].sort());
  assert.equal(JSON.stringify(audit).includes('Aylin Dış'), false);
  assert.equal(JSON.stringify(audit).includes('Yoğun Bakım'), false);
  assert.equal(await prisma.outboxEvent.count({ where: { organizationId: workspaceA, aggregateId: { in: [personId, firstRequest.id, secondRequest.json.id] } } }), 5);
});

test('audit failure rolls back external person and first staffing request together', async () => {
  const suffix = randomUUID();
  const email = `temp-rollback-${suffix}@example.test`;
  const token = await createVerifiedUser(email);
  const workspaceId = await createWorkspace(token, 'Rollback Unit');
  const action = 'temporary-staffing.request.created';
  failAuditActions.add(action);
  const response = await request(`/workspaces/${workspaceId}/temporary-staffing/people`, 'POST', token, { displayName: 'Rollback Person', ...period });
  failAuditActions.delete(action);
  assert.equal(response.status, 500);
  assert.equal(await prisma.externalPerson.count({ where: { organizationId: workspaceId, displayName: 'Rollback Person' } }), 0);
  assert.equal(await prisma.temporaryStaffingRequest.count({ where: { organizationId: workspaceId } }), 0);
});
