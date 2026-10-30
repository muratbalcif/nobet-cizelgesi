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
  const response = await request('/workspaces', 'POST', token, { hospitalName: 'Shift Fixture', unitName: 'Emergency' });
  assert.equal(response.status, 201);
  return response.json.id;
}

before(async () => {
  const url = new URL(process.env.DATABASE_URL);
  assert.ok(['localhost', '127.0.0.1', '::1'].includes(url.hostname), 'shift plan integration tests require loopback PostgreSQL');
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
  const userIds = users.map(({ id }) => id);
  const workspaceIds = userIds.length ? (await prisma.workspaceMembership.findMany({ where: { userId: { in: userIds } }, select: { organizationId: true } })).map(({ organizationId }) => organizationId) : [];
  if (workspaceIds.length) {
    await prisma.shiftNeedRule.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.workspaceHoliday.deleteMany({ where: { organizationId: { in: workspaceIds } } });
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

test('shift catalogue, need rules, holidays and daily projection enforce tenant RBAC and transactional audit', async () => {
  const suffix = randomUUID();
  const ownerToken = await createVerifiedUser(`shift-owner-${suffix}@example.test`);
  const foreignToken = await createVerifiedUser(`shift-foreign-${suffix}@example.test`);
  const viewerToken = await createVerifiedUser(`shift-viewer-${suffix}@example.test`);
  const schedulerToken = await createVerifiedUser(`shift-scheduler-${suffix}@example.test`);
  const ownerUser = await prisma.user.findUniqueOrThrow({ where: { email: `shift-owner-${suffix}@example.test` }, select: { id: true } });
  const viewerUser = await prisma.user.findUniqueOrThrow({ where: { email: `shift-viewer-${suffix}@example.test` }, select: { id: true } });
  const schedulerUser = await prisma.user.findUniqueOrThrow({ where: { email: `shift-scheduler-${suffix}@example.test` }, select: { id: true } });
  const workspaceId = await createWorkspace(ownerToken);
  const foreignWorkspaceId = await createWorkspace(foreignToken);
  await prisma.workspaceMembership.createMany({ data: [
    { organizationId: workspaceId, userId: viewerUser.id, role: 'VIEWER' },
    { organizationId: workspaceId, userId: schedulerUser.id, role: 'SCHEDULER' },
  ] });

  const route = `/workspaces/${workspaceId}`;
  const foreignRoute = `/workspaces/${foreignWorkspaceId}`;
  const typesRoute = `${route}/shift-types`;
  assert.equal((await request(typesRoute, 'GET', ownerToken)).status, 200);
  assert.equal((await request(typesRoute, 'GET', foreignToken)).status, 403);
  assert.equal((await request(`${route}/shift-needs/rules`, 'POST', viewerToken, {})).status, 403);

  const beforeTypes = await prisma.shiftType.count({ where: { organizationId: workspaceId } });
  failAudit = true;
  const rollback = await request(typesRoute, 'POST', ownerToken, { code: `ROLLBACK_${suffix.slice(0, 8)}`, name: 'Rollback', startMinute: 0, durationMinutes: 480, period: 'DAY' });
  failAudit = false;
  assert.equal(rollback.status, 500);
  assert.equal(await prisma.shiftType.count({ where: { organizationId: workspaceId } }), beforeTypes);

  const day = await request(typesRoute, 'POST', ownerToken, { code: 'DAY_A', name: 'Gündüz A', startMinute: 480, durationMinutes: 480, period: 'DAY' });
  const night = await request(typesRoute, 'POST', schedulerToken, { code: 'NIGHT_A', name: 'Gece A', startMinute: 1200, durationMinutes: 720, period: 'NIGHT' });
  const fullDay = await request(typesRoute, 'POST', ownerToken, { code: 'FULL', name: '24 saat', startMinute: 0, durationMinutes: 1440, period: 'DAY' });
  const custom = await request(typesRoute, 'POST', ownerToken, { code: 'CUSTOM', name: 'Özel', startMinute: 300, durationMinutes: 555, period: 'NIGHT' });
  assert.deepEqual([day.status, night.status, fullDay.status, custom.status], [201, 201, 201, 201]);
  assert.equal((await request(`${typesRoute}/${day.json.id}`, 'PATCH', foreignToken, { name: 'Çalıntı' })).status, 403);
  assert.equal((await request(`${route}/shift-needs/rules`, 'POST', ownerToken, { shiftTypeId: (await request(`${foreignRoute}/shift-types`, 'POST', foreignToken, { code: 'FOREIGN', name: 'Foreign', startMinute: 0, durationMinutes: 480, period: 'DAY' })).json.id, dayType: 'WEEKDAY', requiredCount: 1, profession: 'NURSE' })).status, 404);

  const rulesRoute = `${route}/shift-needs/rules`;
  const general = await request(rulesRoute, 'POST', ownerToken, { shiftTypeId: day.json.id, dayType: 'WEEKDAY', requiredCount: 4, profession: 'NURSE' });
  const monday = await request(rulesRoute, 'POST', schedulerToken, { shiftTypeId: day.json.id, dayType: 'WEEKDAY', weekday: 1, requiredCount: 6, profession: 'NURSE' });
  const weekend = await request(rulesRoute, 'POST', ownerToken, { shiftTypeId: night.json.id, dayType: 'WEEKEND', requiredCount: 2, profession: 'DOCTOR', requiredSkillCode: 'ICU' });
  const holidayRule = await request(rulesRoute, 'POST', ownerToken, { shiftTypeId: day.json.id, dayType: 'HOLIDAY', requiredCount: 8, profession: 'NURSE' });
  assert.deepEqual([general.status, monday.status, weekend.status, holidayRule.status], [201, 201, 201, 201]);
  assert.equal((await request(rulesRoute, 'POST', ownerToken, { shiftTypeId: day.json.id, dayType: 'WEEKDAY', requiredCount: 4, profession: 'NURSE' })).status, 409);
  assert.equal((await request(rulesRoute, 'POST', ownerToken, { shiftTypeId: day.json.id, dayType: 'WEEKDAY', weekday: 7, requiredCount: 1, profession: 'NURSE' })).status, 400);
  assert.equal((await request(`${route}/shift-needs/rules`, 'GET', viewerToken)).status, 200);

  const holidaysRoute = `${route}/holidays`;
  const savedHoliday = await request(holidaysRoute, 'POST', ownerToken, { date: '2026-11-01', name: 'Birim tatili' });
  assert.equal(savedHoliday.status, 201);
  assert.equal(savedHoliday.json.date, '2026-11-01');
  const listedHoliday = await request(holidaysRoute, 'GET', ownerToken);
  assert.deepEqual(listedHoliday.json.map(({ date }) => date), ['2026-11-01']);
  assert.equal((await request(holidaysRoute, 'POST', ownerToken, { date: '2026-11-01', name: 'Mükerrer' })).status, 409);
  assert.equal((await request(holidaysRoute, 'GET', foreignToken)).status, 403);
  assert.equal((await request(`${route}/shift-plan/daily-needs?from=2026-10-31&to=2026-11-02`, 'GET', viewerToken)).status, 200);
  const daily = await request(`${route}/shift-plan/daily-needs?from=2026-10-31&to=2026-11-02`, 'GET', ownerToken);
  assert.equal(daily.json.timezone, 'Europe/Istanbul');
  assert.deepEqual(daily.json.items.map(({ localDate, ruleId, requiredCount }) => [localDate, ruleId, requiredCount]), [
    ['2026-10-31', weekend.json.id, 2],
    ['2026-11-01', holidayRule.json.id, 8],
    ['2026-11-02', monday.json.id, 6],
  ]);
  assert.equal(JSON.stringify(daily.json).includes(foreignWorkspaceId), false);
  assert.equal((await request(`${route}/shift-plan/daily-needs?from=2026-02-30&to=2026-03-02`, 'GET', ownerToken)).status, 400);
  assert.equal((await request(`${route}/shift-plan/daily-needs?from=2026-01-01&to=2026-04-04`, 'GET', ownerToken)).status, 400);
  assert.equal((await request(`${foreignRoute}/shift-plan/daily-needs?from=2026-11-01&to=2026-11-02`, 'GET', ownerToken)).status, 403);

  const auditEvents = await prisma.auditEvent.count({ where: { organizationId: workspaceId, action: { startsWith: 'scheduling.' } } });
  assert.ok(auditEvents >= 9);
  const auditedType = await prisma.auditEvent.findFirst({ where: { organizationId: workspaceId, action: 'scheduling.shift-type.created' }, select: { aggregateType: true } });
  assert.equal(auditedType.aggregateType, 'ShiftType');
  await request(`${route}/shift-needs/rules/${general.json.id}/active`, 'PATCH', ownerToken, { active: false });
  const inactive = await request(`${route}/shift-plan/daily-needs?from=2026-11-03&to=2026-11-03`, 'GET', ownerToken);
  assert.deepEqual(inactive.json.items, []);
});
