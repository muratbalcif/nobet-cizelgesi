const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { Test } = require('@nestjs/testing');
const { randomUUID } = require('node:crypto');
const { PrismaClient } = require('@prisma/client');
const { AppModule } = require('../dist/app.module');
const { IDENTITY_EMAIL_SENDER } = require('../dist/modules/identity/application/identity-email-sender.port');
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
  return { status: response.status, json: await response.json() };
}

async function createWorkspace(email, suffix) {
  testEmails.add(email);
  const credentials = { email, password: 'correct-horse-battery-staple!' };
  assert.equal((await request('/auth/register', 'POST', undefined, credentials)).status, 202);
  const verification = generatedEmails.findLast((message) => message.email === email);
  assert.ok(verification);
  assert.equal((await request('/auth/verify-email', 'POST', undefined, { token: verification.token })).status, 200);
  const login = await request('/auth/login', 'POST', undefined, credentials);
  assert.equal(login.status, 200);
  const workspace = await request('/workspaces', 'POST', login.json.accessToken, {
    hospitalName: 'Same display name', unitName: 'Emergency',
  });
  assert.equal(workspace.status, 201);
  return { token: login.json.accessToken, workspaceId: workspace.json.id, suffix };
}

before(async () => {
  const databaseUrl = new URL(process.env.DATABASE_URL);
  assert.ok(['localhost', '127.0.0.1', '::1'].includes(databaseUrl.hostname), 'dashboard integration tests require loopback PostgreSQL');
  const testingModule = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(IDENTITY_EMAIL_SENDER)
    .useValue(emailSender)
    .compile();
  app = testingModule.createNestApplication();
  app.setGlobalPrefix('v1');
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${app.getHttpServer().address().port}/v1`;
});

after(async () => {
  if (app) await app.close();
  const users = testEmails.size
    ? await prisma.user.findMany({ where: { email: { in: [...testEmails] } }, select: { id: true } })
    : [];
  const workspaceIds = users.length
    ? (await prisma.workspaceMembership.findMany({ where: { userId: { in: users.map((user) => user.id) } }, select: { organizationId: true } })).map((membership) => membership.organizationId)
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
    await prisma.session.deleteMany({ where: { userId: { in: users.map((user) => user.id) } } });
    await prisma.department.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.organization.deleteMany({ where: { id: { in: workspaceIds } } });
    await prisma.user.deleteMany({ where: { id: { in: users.map((user) => user.id) } } });
    await prisma.authRateLimitBucket.deleteMany({
      where: { subjectHash: { in: [...testEmails].map(hashRateLimitSubject).concat(hashRateLimitSubject('ip:127.0.0.1')) } },
    });
  }
  await prisma.$disconnect();
});

test('dashboard returns current workspace metrics only and rejects cross-tenant reads', async () => {
  const suffix = randomUUID();
  const a = await createWorkspace(`dashboard-a-${suffix}@example.test`, suffix);
  const b = await createWorkspace(`dashboard-b-${suffix}@example.test`, suffix);
  const now = new Date();
  const tomorrow = new Date(now.getTime() + 24 * 60 * 60 * 1000);
  const nextWeek = new Date(now.getTime() + 6 * 24 * 60 * 60 * 1000);
  const deptA = await prisma.department.findFirstOrThrow({ where: { organizationId: a.workspaceId, name: 'Emergency' } });
  const activeA = await prisma.employee.create({
    data: { organizationId: a.workspaceId, departmentId: deptA.id, fullName: 'A Active', profession: 'NURSE' },
  });
  await prisma.employee.create({
    data: { organizationId: a.workspaceId, departmentId: deptA.id, fullName: 'A Inactive', profession: 'DOCTOR', active: false },
  });
  await prisma.leaveRequest.create({
    data: { organizationId: a.workspaceId, employeeId: activeA.id, startsAt: new Date(now.getTime() - 3_600_000), endsAt: nextWeek, status: 'APPROVED' },
  });
  const shiftType = await prisma.shiftType.create({
    data: { organizationId: a.workspaceId, code: 'DAY', name: 'Gündüz', startMinute: 480, durationMinutes: 480 },
  });
  const schedule = await prisma.schedule.create({
    data: { organizationId: a.workspaceId, departmentId: deptA.id, name: 'Emergency roster', startDate: tomorrow, endDate: nextWeek, status: 'READY' },
  });
  const revision = await prisma.scheduleRevision.create({
    data: { organizationId: a.workspaceId, scheduleId: schedule.id, revisionNumber: 1, status: 'READY', startDate: tomorrow, endDate: nextWeek },
  });
  const shift = await prisma.shiftInstance.create({
    data: { organizationId: a.workspaceId, scheduleId: schedule.id, revisionId: revision.id, shiftTypeId: shiftType.id, startsAt: tomorrow, endsAt: new Date(tomorrow.getTime() + 8 * 3_600_000), requiredCount: 2 },
  });
  await prisma.assignment.create({ data: { organizationId: a.workspaceId, revisionId: revision.id, shiftId: shift.id, employeeId: activeA.id } });

  const deptB = await prisma.department.findFirstOrThrow({ where: { organizationId: b.workspaceId, name: 'Emergency' } });
  await prisma.employee.create({
    data: { organizationId: b.workspaceId, departmentId: deptB.id, fullName: 'B Only', profession: 'DOCTOR' },
  });

  try {
    const own = await request(`/workspaces/${a.workspaceId}/dashboard`, 'GET', a.token);
    assert.equal(own.status, 200);
    assert.equal(own.json.workspace.id, a.workspaceId);
    assert.deepEqual(own.json.personnel, { total: 2, active: 1, onLeave: 1 });
    assert.equal(own.json.upcomingShifts.count, 1);
    assert.equal(own.json.upcomingShifts.items[0].assignedCount, 1);
    assert.ok(own.json.missingDefinitions.includes('rules'));
    assert.equal(JSON.stringify(own.json).includes(b.workspaceId), false);

    const ownB = await request(`/workspaces/${b.workspaceId}/dashboard`, 'GET', b.token);
    assert.equal(ownB.status, 200);
    assert.deepEqual(ownB.json.personnel, { total: 1, active: 1, onLeave: 0 });
    assert.equal(ownB.json.upcomingShifts.count, 0);
    assert.equal((await request(`/workspaces/${b.workspaceId}/dashboard`, 'GET', a.token)).status, 403);
    assert.equal((await request(`/workspaces/${a.workspaceId}/dashboard`)).status, 401);
  } finally {
    // Cleanup is performed in after() so the assertions can still be inspected on failure.
  }
});
