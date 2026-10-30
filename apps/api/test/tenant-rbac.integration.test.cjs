const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { Controller, Get, Patch, Req } = require('@nestjs/common');
const { Test } = require('@nestjs/testing');
const { randomUUID } = require('node:crypto');
const { PrismaClient } = require('@prisma/client');
const { AppModule } = require('../dist/app.module');
const { IDENTITY_EMAIL_SENDER } = require('../dist/modules/identity/application/identity-email-sender.port');
const { WorkspacePermission } = require('../dist/modules/tenancy/presentation/access.decorators');
const { hashRateLimitSubject } = require('../dist/modules/identity/domain/auth-rate-limit');

const prisma = new PrismaClient();
const generatedEmails = [];
const testEmails = [];
const handlerCalls = [];
let app;
let base;

const emailSender = {
  async sendVerificationEmail(email, token) { generatedEmails.push({ email, token }); },
  async sendPasswordResetEmail(email, token) { generatedEmails.push({ email, token }); },
};

class RbacProbeController {
  read(request) {
    handlerCalls.push('read');
    return { organizationId: request.actor.organizationId, role: request.actor.role };
  }

  edit(request) {
    handlerCalls.push('edit');
    return { organizationId: request.actor.organizationId, edited: true };
  }

  publish(request) {
    handlerCalls.push('publish');
    return { organizationId: request.actor.organizationId, published: true };
  }

  exportRoster(request) {
    handlerCalls.push('export');
    return { organizationId: request.actor.organizationId, exported: true };
  }

  unannotated() {
    handlerCalls.push('unannotated');
    return { reached: true };
  }
}
Controller('rbac-probe')(RbacProbeController);
for (const [method, path, decorator, permission] of [
  ['read', ':workspaceId/read', Get, 'schedule:read'],
  ['edit', ':workspaceId/edit', Patch, 'schedule:edit'],
  ['publish', ':workspaceId/publish', Patch, 'schedule:publish'],
  ['exportRoster', ':workspaceId/export', Get, 'schedule:export'],
]) {
  const descriptor = Object.getOwnPropertyDescriptor(RbacProbeController.prototype, method);
  decorator(path)(RbacProbeController.prototype, method, descriptor);
  WorkspacePermission(permission)(RbacProbeController.prototype, method, descriptor);
  Req()(RbacProbeController.prototype, method, 0);
}
Get('unannotated')(
  RbacProbeController.prototype,
  'unannotated',
  Object.getOwnPropertyDescriptor(RbacProbeController.prototype, 'unannotated'),
);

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
  assert.ok(['localhost', '127.0.0.1', '::1'].includes(databaseUrl.hostname), 'RBAC integration tests require loopback PostgreSQL');
  const testingModule = await Test.createTestingModule({
    imports: [AppModule],
    controllers: [RbacProbeController],
  })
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
  if (testEmails.length) {
    const users = await prisma.user.findMany({ where: { email: { in: testEmails } }, select: { id: true } });
    const workspaceIds = await prisma.workspaceMembership.findMany({
      where: { userId: { in: users.map((user) => user.id) } },
      select: { organizationId: true },
    });
    const organizationIds = workspaceIds.map((membership) => membership.organizationId);
    await prisma.auditEvent.deleteMany({ where: { aggregateId: { in: organizationIds } } });
    await prisma.outboxEvent.deleteMany({ where: { aggregateId: { in: organizationIds } } });
    await prisma.workspaceMembership.deleteMany({ where: { userId: { in: users.map((user) => user.id) } } });
    await prisma.department.deleteMany({ where: { organizationId: { in: organizationIds } } });
    await prisma.organization.deleteMany({ where: { id: { in: organizationIds } } });
    await prisma.user.deleteMany({ where: { id: { in: users.map((user) => user.id) } } });
    await prisma.authRateLimitBucket.deleteMany({
      where: {
        subjectHash: {
          in: [
            ...testEmails.map(hashRateLimitSubject),
            hashRateLimitSubject('ip:127.0.0.1'),
          ],
        },
      },
    });
  }
  await prisma.$disconnect();
});

test('central DB-backed guard enforces owner, scheduler, viewer, tenant boundaries and membership revocation', async () => {
  const suffix = randomUUID();
  const ownerEmail = `rbac-owner-${suffix}@example.test`;
  const memberEmail = `rbac-member-${suffix}@example.test`;
  const ownerToken = await createVerifiedUser(ownerEmail);
  const memberToken = await createVerifiedUser(memberEmail);
  const owner = await prisma.user.findUniqueOrThrow({ where: { email: ownerEmail }, select: { id: true } });
  const member = await prisma.user.findUniqueOrThrow({ where: { email: memberEmail }, select: { id: true } });
  const ownerWorkspace = await request('/workspaces', 'POST', ownerToken, { hospitalName: 'RBAC Test', unitName: 'Unit A' });
  const memberWorkspace = await request('/workspaces', 'POST', memberToken, { hospitalName: 'RBAC Test', unitName: 'Unit B' });
  assert.equal(ownerWorkspace.status, 201);
  assert.equal(memberWorkspace.status, 201);
  const workspaceA = ownerWorkspace.json.id;
  const workspaceB = memberWorkspace.json.id;

  try {
    const membership = await prisma.workspaceMembership.create({
      data: { userId: member.id, organizationId: workspaceA, role: 'VIEWER' },
      select: { id: true },
    });
    handlerCalls.length = 0;

    assert.deepEqual((await request(`/rbac-probe/${workspaceA}/read`, 'GET', memberToken)).json, {
      organizationId: workspaceA,
      role: 'VIEWER',
    });
    const forgedViewerEdit = await request(`/rbac-probe/${workspaceA}/edit`, 'PATCH', memberToken, {
      organizationId: workspaceB,
      role: 'OWNER',
    });
    assert.equal(forgedViewerEdit.status, 403);
    assert.equal((await request(`/rbac-probe/${workspaceA}/export`, 'GET', memberToken)).status, 403);
    assert.deepEqual(handlerCalls, ['read']);

    await prisma.workspaceMembership.update({ where: { id: membership.id }, data: { role: 'SCHEDULER' } });
    assert.equal((await request(`/rbac-probe/${workspaceA}/edit`, 'PATCH', memberToken)).status, 200);
    assert.equal((await request(`/rbac-probe/${workspaceA}/export`, 'GET', memberToken)).status, 200);
    assert.equal((await request(`/rbac-probe/${workspaceA}/publish`, 'PATCH', memberToken)).status, 403);

    await prisma.workspaceMembership.update({ where: { id: membership.id }, data: { role: 'OWNER' } });
    assert.equal((await request(`/rbac-probe/${workspaceA}/publish`, 'PATCH', memberToken)).status, 200);
    assert.equal((await request(`/rbac-probe/${workspaceB}/edit`, 'PATCH', ownerToken)).status, 403);
    assert.equal((await request(`/rbac-probe/${workspaceB}/export`, 'GET', ownerToken)).status, 403);

    await prisma.workspaceMembership.update({ where: { id: membership.id }, data: { active: false } });
    assert.equal((await request(`/rbac-probe/${workspaceA}/read`, 'GET', memberToken)).status, 403);
    assert.equal((await request(`/rbac-probe/${workspaceA}/edit`, 'PATCH', memberToken)).status, 403);
    assert.equal((await request(`/rbac-probe/${workspaceA}/export`, 'GET', memberToken)).status, 403);
  } finally {
    await prisma.workspaceMembership.deleteMany({ where: { userId: member.id, organizationId: workspaceA } });
  }
});

test('unannotated protected routes fail closed and public health stays available', async () => {
  const health = await request('/health');
  assert.equal(health.status, 200);
  assert.equal((await request('/workspaces', 'GET')).status, 401);
  const token = await createVerifiedUser(`rbac-unannotated-${randomUUID()}@example.test`);
  assert.equal((await request('/rbac-probe/unannotated', 'GET', token)).status, 403);
  assert.equal(handlerCalls.includes('unannotated'), false);
});
