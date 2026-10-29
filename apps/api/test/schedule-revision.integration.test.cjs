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
const emailSender = {
  async sendVerificationEmail(email, token) { generatedEmails.push({ email, token }); },
  async sendPasswordResetEmail() {},
};
let app;
let base;

async function request(path, method = 'GET', token, data) {
  const response = await fetch(base + path, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(data ? { 'Content-Type': 'application/json' } : {}) },
    body: data ? JSON.stringify(data) : undefined,
    signal: AbortSignal.timeout(5000),
  });
  return { status: response.status, json: await response.json() };
}

async function createOwner(prefix) {
  const email = `${prefix}-${randomUUID()}@example.test`;
  const password = 'correct-horse-battery-staple!';
  testEmails.add(email);
  assert.equal((await request('/auth/register', 'POST', undefined, { email, password })).status, 202);
  const message = generatedEmails.findLast((item) => item.email === email);
  assert.ok(message);
  assert.equal((await request('/auth/verify-email', 'POST', undefined, { token: message.token })).status, 200);
  const login = await request('/auth/login', 'POST', undefined, { email, password });
  assert.equal(login.status, 200);
  return login.json.accessToken;
}

async function createWorkspace(token, name) {
  const workspace = await request('/workspaces', 'POST', token, { hospitalName: name, unitName: 'Emergency' });
  assert.equal(workspace.status, 201);
  return workspace.json.id;
}

before(async () => {
  const url = new URL(process.env.DATABASE_URL);
  assert.ok(['localhost', '127.0.0.1', '::1'].includes(url.hostname), 'schedule revision integration test requires loopback PostgreSQL');
  const testingModule = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(IDENTITY_EMAIL_SENDER).useValue(emailSender)
    .overrideProvider(AUDIT_OUTBOX_WRITER).useValue(new PrismaAuditOutboxWriter())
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
  const userIds = users.map(({ id }) => id);
  const workspaceIds = userIds.length ? (await prisma.workspaceMembership.findMany({ where: { userId: { in: userIds } }, select: { organizationId: true } })).map(({ organizationId }) => organizationId) : [];
  if (workspaceIds.length) {
    const scheduleIds = (await prisma.schedule.findMany({ where: { organizationId: { in: workspaceIds } }, select: { id: true } })).map(({ id }) => id);
    await prisma.assignment.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.shiftInstance.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    for (const scheduleId of scheduleIds) {
      const revisions = await prisma.scheduleRevision.findMany({ where: { scheduleId }, orderBy: { revisionNumber: 'desc' }, select: { id: true } });
      for (const revision of revisions) await prisma.scheduleRevision.delete({ where: { id: revision.id } });
    }
    await prisma.schedule.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.shiftType.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.employee.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.department.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.auditEvent.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.outboxEvent.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.workspaceMembership.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.organization.deleteMany({ where: { id: { in: workspaceIds } } });
  }
  if (userIds.length) await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  if (testEmails.size) await prisma.authRateLimitBucket.deleteMany({ where: { subjectHash: { in: [...testEmails].map(hashRateLimitSubject).concat(hashRateLimitSubject('ip:127.0.0.1')) } } });
  await prisma.$disconnect();
});

test('published schedule revision stays immutable, forks into a new revision and rejects concurrent stale writes', async () => {
  const ownerToken = await createOwner('revision-owner');
  const schedulerToken = await createOwner('revision-scheduler');
  const foreignToken = await createOwner('revision-foreign');
  const ownerEmail = [...testEmails].find((email) => email.startsWith('revision-owner-'));
  const owner = await prisma.user.findUniqueOrThrow({ where: { email: ownerEmail }, select: { id: true } });
  const workspaceId = await createWorkspace(ownerToken, 'Synthetic Revision Hospital');
  const foreignWorkspaceId = await createWorkspace(foreignToken, 'Synthetic Foreign Hospital');
  const schedulerEmail = [...testEmails].find((email) => email.startsWith('revision-scheduler-'));
  const scheduler = await prisma.user.findUniqueOrThrow({ where: { email: schedulerEmail }, select: { id: true } });
  await prisma.workspaceMembership.create({ data: { userId: scheduler.id, organizationId: workspaceId, role: 'SCHEDULER' } });
  const department = await prisma.department.create({ data: { organizationId: workspaceId, name: `Revision ${randomUUID()}` } });
  const scheduleResponse = await request(`/workspaces/${workspaceId}/schedules`, 'POST', ownerToken, {
    departmentId: department.id, name: 'Synthetic roster', startDate: '2026-11-01', endDate: '2026-11-30',
  });
  assert.equal(scheduleResponse.status, 201);
  const scheduleId = scheduleResponse.json.id;
  const first = scheduleResponse.json.revisions[0];
  assert.equal(first.revisionNumber, 1);
  assert.equal(first.status, 'DRAFT');

  const employee = await prisma.employee.create({ data: { organizationId: workspaceId, departmentId: department.id, fullName: 'Synthetic person', profession: 'NURSE' } });
  const shiftType = await prisma.shiftType.create({ data: { organizationId: workspaceId, code: `R${randomUUID().slice(0, 7).toUpperCase()}`, name: 'Test shift', startMinute: 480, durationMinutes: 480 } });
  const shift = await prisma.shiftInstance.create({
    data: { organizationId: workspaceId, scheduleId, revisionId: first.id, shiftTypeId: shiftType.id, startsAt: new Date('2026-11-02T08:00:00Z'), endsAt: new Date('2026-11-02T16:00:00Z'), requiredCount: 1 },
  });
  await prisma.assignment.create({ data: { organizationId: workspaceId, revisionId: first.id, shiftId: shift.id, employeeId: employee.id } });

  assert.equal((await request(`/workspaces/${workspaceId}/schedules/${scheduleId}/revisions/${first.id}/transitions`, 'POST', ownerToken, { expectedVersion: 1, status: 'READY' })).json.version, 2);
  assert.equal((await request(`/workspaces/${workspaceId}/schedules/${scheduleId}/revisions/${first.id}/publish`, 'POST', schedulerToken, { expectedVersion: 2 })).status, 403);
  assert.equal((await request(`/workspaces/${workspaceId}/schedules/${scheduleId}/revisions/${first.id}/publish`, 'POST', ownerToken, { expectedVersion: 2 })).json.version, 3);
  const publishedBefore = await prisma.scheduleRevision.findUniqueOrThrow({ where: { id: first.id }, include: { shifts: { include: { assignments: true } } } });
  assert.equal((await prisma.schedule.findUniqueOrThrow({ where: { id: scheduleId } })).currentPublishedRevisionId, first.id);
  assert.equal((await request(`/workspaces/${workspaceId}/schedules/${scheduleId}/revisions/${first.id}`, 'PATCH', ownerToken, { expectedVersion: 3, startDate: '2026-11-02', endDate: '2026-11-30' })).status, 409);

  const fork = await request(`/workspaces/${workspaceId}/schedules/${scheduleId}/revisions`, 'POST', ownerToken, { sourceRevisionId: first.id, expectedVersion: 3 });
  assert.equal(fork.status, 201);
  assert.equal(fork.json.status, 'DRAFT');
  assert.equal(fork.json.revisionNumber, 2);
  assert.equal(fork.json.parentRevisionId, first.id);
  assert.equal(fork.json.shifts.length, 1);
  assert.equal(fork.json.shifts[0].revisionId, fork.json.id);
  assert.equal(fork.json.shifts[0].assignments.length, 1);
  assert.equal(fork.json.shifts[0].assignments[0].revisionId, fork.json.id);
  const newestPage = await request(`/workspaces/${workspaceId}/schedules/${scheduleId}/revisions?page=1&pageSize=1`, 'GET', ownerToken);
  const olderPage = await request(`/workspaces/${workspaceId}/schedules/${scheduleId}/revisions?page=2&pageSize=1`, 'GET', ownerToken);
  assert.deepEqual(newestPage.json.items.map(({ id }) => id), [fork.json.id]);
  assert.deepEqual(olderPage.json.items.map(({ id }) => id), [first.id]);
  assert.deepEqual(newestPage.json.pagination, { page: 1, pageSize: 1, totalItems: 2, totalPages: 2 });

  const path = `/workspaces/${workspaceId}/schedules/${scheduleId}/revisions/${fork.json.id}`;
  const concurrent = await Promise.all([
    request(path, 'PATCH', ownerToken, { expectedVersion: 1, startDate: '2026-11-01', endDate: '2026-11-29' }),
    request(path, 'PATCH', ownerToken, { expectedVersion: 1, startDate: '2026-11-01', endDate: '2026-11-28' }),
  ]);
  assert.deepEqual(concurrent.map(({ status }) => status).sort(), [200, 409]);
  assert.equal((await request(path, 'PATCH', ownerToken, { expectedVersion: 1, startDate: '2026-11-01', endDate: '2026-11-27' })).status, 409);

  const publishedAfter = await prisma.scheduleRevision.findUniqueOrThrow({ where: { id: first.id }, include: { shifts: { include: { assignments: true } } } });
  assert.equal(publishedAfter.status, 'PUBLISHED');
  assert.equal(publishedAfter.version, publishedBefore.version);
  assert.equal(publishedAfter.startDate.toISOString(), publishedBefore.startDate.toISOString());
  assert.equal(publishedAfter.shifts[0].id, publishedBefore.shifts[0].id);
  assert.equal(publishedAfter.shifts[0].assignments[0].id, publishedBefore.shifts[0].assignments[0].id);
  assert.equal((await request(`/workspaces/${workspaceId}/schedules/${scheduleId}`, 'GET', foreignToken)).status, 403);
  assert.equal((await request(`/workspaces/${foreignWorkspaceId}/schedules/${scheduleId}`, 'GET', ownerToken)).status, 403);
  assert.equal(await prisma.scheduleRevision.count({ where: { scheduleId } }), 2);
  assert.ok(await prisma.auditEvent.count({ where: { organizationId: workspaceId, action: { startsWith: 'schedule.' } } }) >= 5);
});
