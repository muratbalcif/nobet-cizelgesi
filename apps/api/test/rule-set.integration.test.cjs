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
  const response = await request('/workspaces', 'POST', token, { hospitalName: 'Same Hospital', unitName: 'Same Unit' });
  assert.equal(response.status, 201);
  return response.json.id;
}

const rule = {
  minimumRestMinutes: 660,
  maximumWorkMinutesPerRolling7Days: 2880,
  maximumConsecutiveShiftDays: 6,
  fairnessWeights: { weekend: 60, night: 40, holiday: 20, preference: 10 },
  requiredQualifications: [{ profession: 'NURSE', skillCode: 'ICU' }],
};

before(async () => {
  const databaseUrl = new URL(process.env.DATABASE_URL);
  assert.ok(['localhost', '127.0.0.1', '::1'].includes(databaseUrl.hostname), 'rule-set integration tests require loopback PostgreSQL');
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
    await prisma.ruleSetVersion.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.ruleSet.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.auditEvent.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.outboxEvent.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.workspaceMembership.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.department.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.organization.deleteMany({ where: { id: { in: workspaceIds } } });
    await prisma.session.deleteMany({ where: { userId: { in: userIds } } });
  }
  if (userIds.length) await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await prisma.$disconnect();
});

test('workspace policy reads are tenant scoped and each save appends an immutable version', async () => {
  const suffix = randomUUID();
  const ownerAEmail = `rule-owner-a-${suffix}@example.test`;
  const ownerBEmail = `rule-owner-b-${suffix}@example.test`;
  const viewerEmail = `rule-viewer-${suffix}@example.test`;
  const ownerAToken = await createVerifiedUser(ownerAEmail);
  const ownerBToken = await createVerifiedUser(ownerBEmail);
  const viewerToken = await createVerifiedUser(viewerEmail);
  const workspaceA = await createWorkspace(ownerAToken);
  const workspaceB = await createWorkspace(ownerBToken);
  const viewer = await prisma.user.findUniqueOrThrow({ where: { email: viewerEmail }, select: { id: true } });
  await prisma.workspaceMembership.create({ data: { userId: viewer.id, organizationId: workspaceA, role: 'VIEWER' } });
  const routeA = `/workspaces/${workspaceA}/rule-set`;
  const routeB = `/workspaces/${workspaceB}/rule-set`;

  assert.equal((await request(`${routeA}/versions`, 'GET')).status, 401);
  assert.equal((await request(routeA, 'GET', ownerAToken)).json.current, null);
  assert.deepEqual((await request(`${routeA}/versions`, 'GET', viewerToken)).json.items, []);
  assert.equal((await request(routeB, 'GET', ownerAToken)).status, 403);
  assert.equal((await request(`${routeA}/versions`, 'POST', viewerToken, rule)).status, 403);
  assert.equal((await request(`${routeA}/versions`, 'POST', ownerAToken, { ...rule, organizationId: workspaceB })).status, 400);

  const first = await request(`${routeA}/versions`, 'POST', ownerAToken, rule);
  assert.equal(first.status, 201, JSON.stringify(first.json));
  assert.equal(first.json.version, 1);
  assert.equal(first.json.schemaVersion, 2);
  assert.match(first.json.checksum, /^[a-f0-9]{64}$/);
  assert.equal(first.json.snapshot.requiredQualifications[0].skillCode, 'ICU');

  const secondRule = { ...rule, maximumConsecutiveShiftDays: 5 };
  const second = await request(`${routeA}/versions`, 'POST', ownerAToken, secondRule);
  assert.equal(second.status, 201);
  assert.equal(second.json.version, 2);
  const history = await request(`${routeA}/versions`, 'GET', ownerAToken);
  assert.deepEqual(history.json.items.map(({ version }) => version), [2, 1]);
  assert.deepEqual(history.json.items[1].snapshot, first.json.snapshot);
  assert.equal(history.json.items[1].checksum, first.json.checksum);
  assert.equal((await request(routeA, 'GET', ownerAToken)).json.current.version, 2);
  assert.equal((await request(routeB, 'GET', ownerBToken)).json.current, null);
  assert.equal(JSON.stringify(history.json).includes(workspaceB), false);

  const audit = await prisma.auditEvent.findMany({ where: { organizationId: workspaceA, aggregateType: 'RuleSetVersion' }, select: { action: true, aggregateId: true, payload: true } });
  assert.equal(audit.length, 2);
  assert.ok(audit.every(({ action, payload }) => action === 'policies.rule-set-version.created' && !('snapshot' in payload)));
  assert.equal(await prisma.outboxEvent.count({ where: { organizationId: workspaceA, aggregateType: 'RuleSetVersion' } }), 2);
  assert.equal((await request(`${routeA}/versions/${first.json.id}`, 'PATCH', ownerAToken, rule)).status, 404);
  assert.equal((await request(`${routeA}/versions/${first.json.id}`, 'DELETE', ownerAToken)).status, 404);
});

test('concurrent saves are sequential and audit failure rolls back the new version', async () => {
  const suffix = randomUUID();
  const ownerEmail = `rule-race-${suffix}@example.test`;
  const token = await createVerifiedUser(ownerEmail);
  const workspaceId = await createWorkspace(token);
  const route = `/workspaces/${workspaceId}/rule-set`;
  const [left, right] = await Promise.all([
    request(`${route}/versions`, 'POST', token, rule),
    request(`${route}/versions`, 'POST', token, { ...rule, maximumConsecutiveShiftDays: 5 }),
  ]);
  assert.deepEqual([left.status, right.status].sort(), [201, 201]);
  assert.deepEqual([left.json.version, right.json.version].sort((a, b) => a - b), [1, 2]);

  const failAction = 'policies.rule-set-version.created';
  failAuditActions.add(failAction);
  const failed = await request(`${route}/versions`, 'POST', token, { ...rule, maximumConsecutiveShiftDays: 4 });
  failAuditActions.delete(failAction);
  assert.equal(failed.status, 500);
  assert.equal(await prisma.ruleSetVersion.count({ where: { organizationId: workspaceId } }), 2);
  assert.equal((await prisma.ruleSet.findUniqueOrThrow({ where: { organizationId: workspaceId } })).currentVersion, 2);
  assert.equal(await prisma.auditEvent.count({ where: { organizationId: workspaceId, aggregateType: 'RuleSetVersion' } }), 2);
});
