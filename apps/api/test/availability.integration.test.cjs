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
let app;
let base;
let failAudit = false;
const realAuditWriter = new PrismaAuditOutboxWriter();
const auditWriter = {
  append(tx, record) { if (failAudit) throw new Error('forced audit failure'); return realAuditWriter.append(tx, record); },
  appendMany(tx, records) { if (failAudit) throw new Error('forced audit failure'); return realAuditWriter.appendMany(tx, records); },
};
const emailSender = {
  async sendVerificationEmail(email, token) { generatedEmails.push({ email, token }); },
  async sendPasswordResetEmail() {},
};

async function request(path, method = 'GET', token, data) {
  const response = await fetch(base + path, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(data ? { 'Content-Type': 'application/json' } : {}) },
    body: data ? JSON.stringify(data) : undefined,
    signal: AbortSignal.timeout(5000),
  });
  return { status: response.status, json: await response.json() };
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

async function createWorkspace(token) {
  const result = await request('/workspaces', 'POST', token, { hospitalName: 'Leave Fixture', unitName: 'Emergency' });
  assert.equal(result.status, 201);
  return result.json.id;
}

async function createEmployee(workspaceId, token, fullName) {
  const result = await request(`/workspaces/${workspaceId}/employees`, 'POST', token, { fullName, profession: 'NURSE' });
  assert.equal(result.status, 201);
  return result.json.id;
}

before(async () => {
  const databaseUrl = new URL(process.env.DATABASE_URL);
  assert.ok(['localhost', '127.0.0.1', '::1'].includes(databaseUrl.hostname), 'availability integration tests require loopback PostgreSQL');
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
  const users = testEmails.size ? await prisma.user.findMany({ where: { email: { in: [...testEmails] } }, select: { id: true } }) : [];
  const userIds = users.map((user) => user.id);
  const workspaceIds = userIds.length
    ? (await prisma.workspaceMembership.findMany({ where: { userId: { in: userIds } }, select: { organizationId: true } })).map((item) => item.organizationId)
    : [];
  if (workspaceIds.length) {
    await prisma.availability.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.leaveRequest.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.assignment.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.shiftInstance.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.employeeSkill.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.schedule.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.shiftType.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.ruleConfiguration.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.employee.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.department.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.auditEvent.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.outboxEvent.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.workspaceMembership.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.department.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.organization.deleteMany({ where: { id: { in: workspaceIds } } });
  }
  if (userIds.length) await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  if (testEmails.size) await prisma.authRateLimitBucket.deleteMany({ where: { subjectHash: { in: [...testEmails].map(hashRateLimitSubject).concat(hashRateLimitSubject('ip:127.0.0.1')) } } });
  await prisma.$disconnect();
});

test('leave and availability API enforces tenant RBAC, conflicts, audit atomicity and solver projection', async () => {
  const suffix = randomUUID();
  const ownerToken = await createVerifiedUser(`leave-owner-${suffix}@example.test`);
  const viewerToken = await createVerifiedUser(`leave-viewer-${suffix}@example.test`);
  const foreignToken = await createVerifiedUser(`leave-foreign-${suffix}@example.test`);
  const viewer = await prisma.user.findUniqueOrThrow({ where: { email: `leave-viewer-${suffix}@example.test` }, select: { id: true } });
  const workspaceId = await createWorkspace(ownerToken);
  const foreignWorkspaceId = await createWorkspace(foreignToken);
  const employeeId = await createEmployee(workspaceId, ownerToken, 'Availability Employee');
  const foreignEmployeeId = await createEmployee(foreignWorkspaceId, foreignToken, 'Foreign Employee');
  await prisma.workspaceMembership.create({ data: { organizationId: workspaceId, userId: viewer.id, role: 'VIEWER' } });

  const route = `/workspaces/${workspaceId}`;
  const query = '?from=2026-11-01T00:00:00Z&to=2026-12-01T00:00:00Z';
  const viewerRead = await request(`${route}/leave-requests${query}`, 'GET', viewerToken);
  assert.equal(viewerRead.status, 200);
  assert.equal((await request(`${route}/leave-requests`, 'POST', viewerToken, { employeeId, startsAt: '2026-11-01T00:00:00Z', endsAt: '2026-11-02T00:00:00Z', leaveType: 'ANNUAL' })).status, 403);
  assert.equal((await request(`/workspaces/${workspaceId}/availability${query}`, 'GET', foreignToken)).status, 403);
  assert.equal((await request(`${route}/leave-requests`, 'POST', ownerToken, { employeeId: foreignEmployeeId, startsAt: '2026-11-01T00:00:00Z', endsAt: '2026-11-02T00:00:00Z', leaveType: 'ANNUAL' })).status, 404);

  const leaveBody = { employeeId, startsAt: '2026-11-01T00:00:00Z', endsAt: '2026-11-03T00:00:00Z', leaveType: 'ANNUAL' };
  const requested = await request(`${route}/leave-requests`, 'POST', ownerToken, leaveBody);
  assert.equal(requested.status, 201);
  assert.equal(requested.json.status, 'REQUESTED');
  assert.equal(requested.json.leaveType, 'ANNUAL');
  assert.equal((await request(`${route}/leave-requests`, 'POST', ownerToken, { ...leaveBody, startsAt: '2026-11-02T00:00:00Z', endsAt: '2026-11-04T00:00:00Z' })).status, 409);

  assert.equal((await request(`${route}/leave-requests/${requested.json.id}/decision`, 'PATCH', ownerToken, { status: 'REJECTED' })).status, 200);
  const nextRequest = await request(`${route}/leave-requests`, 'POST', ownerToken, leaveBody);
  assert.equal(nextRequest.status, 201);
  const approved = await request(`${route}/leave-requests/${nextRequest.json.id}/decision`, 'PATCH', ownerToken, { status: 'APPROVED' });
  assert.equal(approved.status, 200);
  assert.equal(approved.json.status, 'APPROVED');
  assert.equal((await request(`${route}/leave-requests/${nextRequest.json.id}/decision`, 'PATCH', ownerToken, { status: 'REJECTED' })).status, 409);

  const unavailableBody = { employeeId, startsAt: '2026-11-05T00:00:00Z', endsAt: '2026-11-06T00:00:00Z', kind: 'UNAVAILABLE' };
  const unavailable = await request(`${route}/availability`, 'POST', ownerToken, unavailableBody);
  assert.equal(unavailable.status, 201);
  assert.equal((await request(`${route}/availability`, 'POST', ownerToken, { ...unavailableBody, startsAt: '2026-11-05T12:00:00Z' })).status, 409);
  const preference = await request(`${route}/availability`, 'POST', ownerToken, { employeeId, startsAt: '2026-11-07T00:00:00Z', endsAt: '2026-11-08T00:00:00Z', kind: 'PREFERENCE', preferenceCode: 'NIGHT', weight: 4 });
  assert.equal(preference.status, 201);
  assert.equal((await request(`${route}/availability`, 'POST', ownerToken, { employeeId, startsAt: '2026-11-09T00:00:00Z', endsAt: '2026-11-10T00:00:00Z', kind: 'PREFERENCE', preferenceCode: 'DAY', weight: 6 })).status, 400);
  assert.equal((await request(`${route}/availability`, 'POST', ownerToken, { ...unavailableBody, employeeId: randomUUID() })).status, 404);

  const solver = await request(`${route}/availability/solver-input${query}`, 'GET', ownerToken);
  assert.equal(solver.status, 200);
  assert.deepEqual(solver.json.employees, [{ employeeId }]);
  assert.equal(solver.json.approvedAbsences.length, 1);
  assert.equal(solver.json.approvedAbsences[0].employeeId, employeeId);
  assert.deepEqual(solver.json.unavailablePeriods, [{ employeeId, startsAt: '2026-11-05T00:00:00.000Z', endsAt: '2026-11-06T00:00:00.000Z' }]);
  assert.deepEqual(solver.json.preferences, [{ employeeId, code: 'NIGHT', startsAt: '2026-11-07T00:00:00.000Z', endsAt: '2026-11-08T00:00:00.000Z', weight: 4 }]);
  assert.equal(JSON.stringify(solver.json).includes('Availability Employee'), false);
  assert.equal((await request(`${route}/availability/solver-input?from=2026-01-01T00:00:00Z&to=2026-04-05T00:00:00Z`, 'GET', ownerToken)).status, 400);

  const auditCount = await prisma.auditEvent.count({ where: { organizationId: workspaceId, action: { startsWith: 'availability.' } } });
  assert.ok(auditCount >= 5);
  const leaveAudit = await prisma.auditEvent.findFirst({ where: { organizationId: workspaceId, action: 'availability.leave.requested' }, select: { aggregateType: true } });
  assert.equal(leaveAudit.aggregateType, 'LeaveRequest');
  const existingAvailabilityCount = await prisma.availability.count({ where: { organizationId: workspaceId } });
  failAudit = true;
  const rollback = await request(`${route}/availability`, 'POST', ownerToken, { employeeId, startsAt: '2026-11-11T00:00:00Z', endsAt: '2026-11-12T00:00:00Z', kind: 'UNAVAILABLE' });
  failAudit = false;
  assert.equal(rollback.status, 500);
  assert.equal(await prisma.availability.count({ where: { organizationId: workspaceId } }), existingAvailabilityCount);
});
