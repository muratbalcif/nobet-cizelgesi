const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { Test } = require('@nestjs/testing');
const { randomUUID } = require('node:crypto');
const { PrismaClient } = require('@prisma/client');
const { AppModule } = require('../dist/app.module');
const { IDENTITY_EMAIL_SENDER } = require('../dist/modules/identity/application/identity-email-sender.port');
const { configureApi } = require('../dist/shared/http/configure-api');
const { hashRateLimitSubject } = require('../dist/modules/identity/domain/auth-rate-limit');

const prisma = new PrismaClient();
const generatedEmails = [];
const testEmails = new Set();
let app;
let base;

const emailSender = {
  async sendVerificationEmail(email, token) { generatedEmails.push({ email, token }); },
  async sendPasswordResetEmail() {},
};

async function request(path, method = 'GET', token, data) {
  const response = await fetch(base + path, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(data ? { 'Content-Type': 'application/json' } : {}),
    },
    body: data ? JSON.stringify(data) : undefined,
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

async function createWorkspace(token, label) {
  const response = await request('/workspaces', 'POST', token, {
    hospitalName: 'Workforce Shared Name', unitName: 'Emergency',
  });
  assert.equal(response.status, 201, label);
  return response.json.id;
}

before(async () => {
  const databaseUrl = new URL(process.env.DATABASE_URL);
  assert.ok(['localhost', '127.0.0.1', '::1'].includes(databaseUrl.hostname), 'workforce integration tests require loopback PostgreSQL');
  const testingModule = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(IDENTITY_EMAIL_SENDER)
    .useValue(emailSender)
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
  const userIds = users.map((user) => user.id);
  const workspaceIds = userIds.length
    ? (await prisma.workspaceMembership.findMany({ where: { userId: { in: userIds } }, select: { organizationId: true } })).map((membership) => membership.organizationId)
    : [];
  if (workspaceIds.length) {
    await prisma.assignment.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.shiftInstance.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.leaveRequest.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.employeeSkill.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.schedule.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.shiftType.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.ruleConfiguration.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.employee.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.department.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.auditEvent.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.outboxEvent.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.workspaceMembership.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.session.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.department.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.organization.deleteMany({ where: { id: { in: workspaceIds } } });
  }
  if (userIds.length) await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  if (testEmails.size) {
    await prisma.authRateLimitBucket.deleteMany({
      where: { subjectHash: { in: [...testEmails].map(hashRateLimitSubject).concat(hashRateLimitSubject('ip:127.0.0.1')) } },
    });
  }
  await prisma.$disconnect();
});

test('workforce CRUD, filters, pagination, audit and workspace RBAC preserve tenant isolation', async () => {
  const suffix = randomUUID();
  const ownerEmail = `workforce-owner-${suffix}@example.test`;
  const memberEmail = `workforce-member-${suffix}@example.test`;
  const ownerToken = await createVerifiedUser(ownerEmail);
  const memberToken = await createVerifiedUser(memberEmail);
  const owner = await prisma.user.findUniqueOrThrow({ where: { email: ownerEmail }, select: { id: true } });
  const member = await prisma.user.findUniqueOrThrow({ where: { email: memberEmail }, select: { id: true } });
  const workspaceA = await createWorkspace(ownerToken, 'workspace A');
  const workspaceB = await createWorkspace(memberToken, 'workspace B');
  await prisma.workspaceMembership.create({ data: { userId: member.id, organizationId: workspaceA, role: 'VIEWER' } });
  const departmentA = await prisma.department.create({ data: { organizationId: workspaceA, name: 'Emergency A' } });
  const departmentB = await prisma.department.create({ data: { organizationId: workspaceB, name: 'Emergency B' } });
  const route = `/workspaces/${workspaceA}/employees`;

  const forgedTenant = await request(route, 'POST', ownerToken, {
    fullName: 'Forged Employee', profession: 'NURSE', organizationId: workspaceB,
  });
  assert.equal(forgedTenant.status, 400);
  assert.equal((await request(route, 'POST', ownerToken, { fullName: '  ', profession: 'NURSE' })).status, 400);
  assert.equal((await request(`${route}?skillCode=ICU%20RN`, 'GET', ownerToken)).status, 200);
  const foreignDepartment = await request(route, 'POST', ownerToken, {
    fullName: 'Foreign Department', profession: 'NURSE', departmentId: departmentB.id,
  });
  assert.equal(foreignDepartment.status, 400);

  const created = await request(route, 'POST', ownerToken, {
    fullName: 'Ada A', profession: 'NURSE', skills: ['acls', 'Yoğun bakım'], fte: 0.8, departmentId: departmentA.id,
  });
  assert.equal(created.status, 201);
  const adaId = created.json.id;
  assert.equal(created.json.fte, '0.80');
  assert.deepEqual(created.json.skills, ['ACLS', 'YOĞUN BAKIM']);
  assert.equal(created.json.department.id, departmentA.id);
  const byReadableLabel = await request(`${route}?skillCode=${encodeURIComponent('yoğun bakım')}`, 'GET', ownerToken);
  assert.equal(byReadableLabel.status, 200);
  assert.deepEqual(byReadableLabel.json.items.map((item) => item.fullName), ['Ada A']);

  for (const fullName of ['Banu B', 'Derya D']) {
    const result = await request(route, 'POST', ownerToken, {
      fullName, profession: 'NURSE', skills: ['ACLS'], fte: 1,
    });
    assert.equal(result.status, 201);
  }
  const foreignEmployee = await request(`/workspaces/${workspaceB}/employees`, 'POST', memberToken, {
    fullName: 'Ada A', profession: 'NURSE', skills: ['ACLS'], departmentId: departmentB.id,
  });
  assert.equal(foreignEmployee.status, 201);

  const filtered = await request(`${route}?search=a&profession=NURSE&skillCode=ACLS&active=true&page=1&pageSize=2`, 'GET', ownerToken);
  assert.equal(filtered.status, 200);
  assert.equal(filtered.json.total, 3);
  assert.deepEqual(filtered.json.items.map((item) => item.fullName), ['Ada A', 'Banu B']);
  assert.equal(filtered.json.page, 1);
  assert.equal(filtered.json.pageSize, 2);
  assert.equal(filtered.json.totalPages, 2);
  const secondPage = await request(`${route}?search=a&profession=NURSE&skillCode=ACLS&active=true&page=2&pageSize=2`, 'GET', ownerToken);
  assert.deepEqual(secondPage.json.items.map((item) => item.fullName), ['Derya D']);
  assert.equal(JSON.stringify(filtered.json).includes(foreignEmployee.json.id), false);
  assert.equal((await request(`${route}?pageSize=101`, 'GET', ownerToken)).status, 400);
  assert.equal((await request(`${route}?active=false`, 'GET', ownerToken)).json.total, 0);

  assert.equal((await request(`${route}/${adaId}`, 'GET', ownerToken)).status, 200);
  assert.equal((await request(`${route}/${foreignEmployee.json.id}`, 'GET', ownerToken)).status, 404);
  assert.equal((await request(`/workspaces/${workspaceB}/employees`, 'GET', ownerToken)).status, 403);
  assert.equal((await request(route, 'GET', memberToken)).status, 403);
  assert.equal((await request(route)).status, 401);

  const edited = await request(`${route}/${adaId}`, 'PATCH', ownerToken, {
    fullName: 'Ada Updated', profession: 'MIDWIFE', skills: ['bls'], fte: 0.75,
  });
  assert.equal(edited.status, 200);
  assert.equal(edited.json.fte, '0.75');
  assert.deepEqual(edited.json.skills, ['BLS']);
  assert.equal((await request(`${route}/${foreignEmployee.json.id}`, 'PATCH', ownerToken, { fullName: 'Stolen' })).status, 404);

  const shiftType = await prisma.shiftType.create({
    data: { organizationId: workspaceA, code: `W${suffix.slice(0, 7)}`, name: 'Test', startMinute: 480, durationMinutes: 480 },
  });
  const schedule = await prisma.schedule.create({
    data: { organizationId: workspaceA, departmentId: departmentA.id, name: 'Test', startDate: new Date('2026-11-01'), endDate: new Date('2026-11-30'), status: 'DRAFT' },
  });
  const revision = await prisma.scheduleRevision.create({
    data: { organizationId: workspaceA, scheduleId: schedule.id, revisionNumber: 1, status: 'DRAFT', startDate: new Date('2026-11-01'), endDate: new Date('2026-11-30') },
  });
  const shift = await prisma.shiftInstance.create({
    data: { organizationId: workspaceA, scheduleId: schedule.id, revisionId: revision.id, shiftTypeId: shiftType.id, startsAt: new Date('2026-11-01T08:00:00Z'), endsAt: new Date('2026-11-01T16:00:00Z'), requiredCount: 1 },
  });
  await prisma.assignment.create({ data: { organizationId: workspaceA, revisionId: revision.id, shiftId: shift.id, employeeId: adaId } });
  await prisma.leaveRequest.create({
    data: { organizationId: workspaceA, employeeId: adaId, startsAt: new Date('2026-11-02T00:00:00Z'), endsAt: new Date('2026-11-03T00:00:00Z'), status: 'REQUESTED' },
  });

  const deactivated = await request(`${route}/${adaId}/deactivate`, 'PATCH', ownerToken);
  assert.equal(deactivated.status, 200);
  assert.equal(deactivated.json.active, false);
  assert.equal(await prisma.assignment.count({ where: { organizationId: workspaceA, employeeId: adaId } }), 1);
  assert.equal(await prisma.leaveRequest.count({ where: { organizationId: workspaceA, employeeId: adaId } }), 1);
  assert.equal((await request(`${route}/${foreignEmployee.json.id}/deactivate`, 'PATCH', ownerToken)).status, 404);
  assert.equal((await request(`${route}/${adaId}/activate`, 'PATCH', ownerToken)).json.active, true);

  const actions = await prisma.auditEvent.findMany({ where: { aggregateId: adaId }, select: { action: true, payload: true } });
  assert.deepEqual(actions.map((event) => event.action).sort(), [
    'workforce.employee.activated', 'workforce.employee.created', 'workforce.employee.deactivated', 'workforce.employee.updated',
  ]);
  assert.equal(JSON.stringify(actions).includes('Ada'), false);
  assert.equal(await prisma.outboxEvent.count({ where: { aggregateId: adaId } }), 4);
});
