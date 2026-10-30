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
const { checksumRuleSetSnapshot } = require('../dist/modules/policies/domain/rule-set-policy');

const prisma = new PrismaClient();
const messages = [];
const testEmails = new Set();
let app;
let base;
const emailSender = {
  async sendVerificationEmail(email, token) { messages.push({ email, token }); },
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

async function createOwner() {
  const email = `calendar-${randomUUID()}@example.test`;
  testEmails.add(email);
  const password = 'correct-horse-battery-staple!';
  assert.equal((await request('/auth/register', 'POST', undefined, { email, password })).status, 202);
  const message = messages.findLast((item) => item.email === email);
  assert.ok(message);
  assert.equal((await request('/auth/verify-email', 'POST', undefined, { token: message.token })).status, 200);
  const login = await request('/auth/login', 'POST', undefined, { email, password });
  assert.equal(login.status, 200);
  return { token: login.json.accessToken, email };
}

before(async () => {
  const url = new URL(process.env.DATABASE_URL);
  assert.ok(['localhost', '127.0.0.1', '::1'].includes(url.hostname), 'schedule calendar integration requires loopback PostgreSQL');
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
    await prisma.generationJob.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.assignment.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.shiftInstance.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    for (const scheduleId of scheduleIds) {
      const revisions = await prisma.scheduleRevision.findMany({ where: { scheduleId }, orderBy: { revisionNumber: 'desc' }, select: { id: true } });
      for (const revision of revisions) await prisma.scheduleRevision.delete({ where: { id: revision.id } });
    }
    await prisma.schedule.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.ruleSetVersion.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.ruleSet.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.shiftNeedRule.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.shiftType.deleteMany({ where: { organizationId: { in: workspaceIds } } });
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

test('calendar returns newest revision and only a verified matching solver result within its workspace', async () => {
  const owner = await createOwner();
  const outsider = await createOwner();
  const ownerRow = await prisma.user.findUniqueOrThrow({ where: { email: owner.email }, select: { id: true } });
  const ownerWorkspace = await request('/workspaces', 'POST', owner.token, { hospitalName: 'Synthetic Calendar Hospital', unitName: 'Night Unit', timezone: 'America/Los_Angeles' });
  const outsiderWorkspace = await request('/workspaces', 'POST', outsider.token, { hospitalName: 'Other Synthetic Hospital', unitName: 'Other Unit', timezone: 'UTC' });
  assert.equal(ownerWorkspace.status, 201);
  assert.equal(outsiderWorkspace.status, 201);
  const workspaceId = ownerWorkspace.json.id;
  const outsiderWorkspaceId = outsiderWorkspace.json.id;
  await prisma.workspaceHoliday.create({ data: { organizationId: workspaceId, date: new Date('2026-11-01T00:00:00.000Z'), name: 'Workspace holiday' } });
  await prisma.workspaceHoliday.create({ data: { organizationId: workspaceId, date: new Date('2026-11-02T00:00:00.000Z'), name: 'Inactive holiday', active: false } });
  await prisma.workspaceHoliday.create({ data: { organizationId: outsiderWorkspaceId, date: new Date('2026-11-01T00:00:00.000Z'), name: 'Foreign holiday' } });
  const department = await prisma.department.create({ data: { organizationId: workspaceId, name: `Calendar ${randomUUID()}` } });
  const created = await request(`/workspaces/${workspaceId}/schedules`, 'POST', owner.token, {
    departmentId: department.id, name: 'November coverage', startDate: '2026-11-01', endDate: '2026-11-30',
  });
  assert.equal(created.status, 201);
  const latest = created.json.revisions[0];
  const ruleSet = await prisma.ruleSet.create({ data: { organizationId: workspaceId, currentVersion: 1 } });
  const ruleSnapshot = { minimumRestMinutes: 660, maximumWorkMinutesPerRolling7Days: 2880, maximumConsecutiveShiftDays: 5, fairnessWeights: { weekend: 10, night: 10, holiday: 10, preference: 5 }, requiredQualifications: [] };
  const ruleVersion = await prisma.ruleSetVersion.create({ data: { organizationId: workspaceId, ruleSetId: ruleSet.id, version: 1, schemaVersion: 2,
    checksum: checksumRuleSetSnapshot(ruleSnapshot, 2), snapshot: ruleSnapshot, createdBy: ownerRow.id } });
  await prisma.scheduleRevision.update({ where: { id: latest.id }, data: { rulesetVersionId: ruleVersion.id } });
  const employee = await prisma.employee.create({ data: { organizationId: workspaceId, departmentId: department.id, fullName: 'Synthetic Calendar Nurse', profession: 'NURSE' } });
  await prisma.employee.create({ data: { organizationId: workspaceId, fullName: 'Inactive Calendar Doctor', profession: 'DOCTOR', active: false } });
  await prisma.employee.create({ data: { organizationId: outsiderWorkspaceId, fullName: 'Foreign Workspace Nurse', profession: 'NURSE' } });
  const shiftType = await prisma.shiftType.create({ data: { organizationId: workspaceId, code: `CAL${randomUUID().slice(0, 5).toUpperCase()}`, name: 'Night shift', startMinute: 1320, durationMinutes: 600 } });
  const shift = await prisma.shiftInstance.create({
    data: { organizationId: workspaceId, scheduleId: created.json.id, revisionId: latest.id, shiftTypeId: shiftType.id,
      startsAt: new Date('2026-11-01T07:30:00Z'), endsAt: new Date('2026-11-01T17:30:00Z'), requiredCount: 1 },
  });
  await prisma.assignment.create({ data: { organizationId: workspaceId, revisionId: latest.id, shiftId: shift.id, employeeId: employee.id, source: 'MANUAL' } });
  await prisma.shiftNeedRule.create({ data: { organizationId: workspaceId, shiftTypeId: shiftType.id, dayType: 'WEEKEND', requiredCount: 1, profession: 'NURSE' } });
  assert.equal((await request(`/workspaces/${workspaceId}/schedules/${created.json.id}/revisions/${latest.id}/transitions`, 'POST', owner.token, { expectedVersion: 1, status: 'READY' })).status, 201);
  assert.equal((await request(`/workspaces/${workspaceId}/schedules/${created.json.id}/revisions/${latest.id}/publish`, 'POST', owner.token, { expectedVersion: 2, idempotencyKey: randomUUID() })).status, 201);
  const forked = await request(`/workspaces/${workspaceId}/schedules/${created.json.id}/revisions`, 'POST', owner.token, { sourceRevisionId: latest.id, expectedVersion: 3 });
  assert.equal(forked.status, 201);
  await prisma.scheduleRevision.update({ where: { id: forked.json.id }, data: { status: 'READY', version: 3 } });
  const publishedSnapshot = await prisma.scheduleRevision.findUniqueOrThrow({ where: { id: latest.id }, select: { status: true, version: true } });
  const forkShiftId = forked.json.shifts[0].id;
  await prisma.shiftInstance.update({ where: { id: forkShiftId }, data: { requiredCount: 2 } });
  await prisma.scheduleRevision.update({ where: { id: forked.json.id }, data: { rulesetVersionId: ruleVersion.id } });
  const jobId = randomUUID();
  const snapshotHash = `sha256:${'a'.repeat(64)}`;
  const solverResult = {
    schemaVersion: '1.0', jobId, tenantId: workspaceId, scheduleId: created.json.id, revisionId: forked.json.id, snapshotHash,
    rulesetVersionId: ruleVersion.id, solverVersion: 'synthetic-test', status: 'FEASIBLE', assignments: [{ employeeId: employee.id, shiftId: forkShiftId }],
    objective: { value: 0, components: {} }, diagnostics: [], runtimeMs: 1, seed: 1,
    independentValidation: { valid: true, validatorVersion: '1', verifiedAt: new Date().toISOString(), crossUnitTemporaryStaffing: 'UNVERIFIED', warnings: ['CROSS_UNIT_TEMPORARY_STAFFING_UNVERIFIED'], violations: [] },
  };
  await prisma.generationJob.create({ data: { jobId, organizationId: workspaceId, scheduleId: created.json.id, revisionId: forked.json.id,
    createdBy: ownerRow.id, sourceRevisionVersion: 1, snapshotHash, status: 'COMPLETED', progress: 100, idempotencyKey: randomUUID(), result: solverResult } });

  const calendar = await request(`/workspaces/${workspaceId}/schedules/calendar?year=2026&month=11`, 'GET', owner.token);
  assert.equal(calendar.status, 200);
  assert.equal(calendar.json.timezone, 'America/Los_Angeles');
  assert.deepEqual(calendar.json.items.map((item) => item.localDate), ['2026-11-01']);
  assert.equal(calendar.json.items[0].revisionId, forked.json.id);
  assert.equal(calendar.json.items[0].revisionVersion, 3);
  assert.equal(calendar.json.items[0].shiftId, forkShiftId);
  assert.equal(calendar.json.items[0].revisionStatus, 'READY');
  assert.equal(calendar.json.items[0].assignedCount, 1);
  assert.equal(calendar.json.items[0].openCount, 1);
  assert.deepEqual(calendar.json.items[0].assignments.map(({ fullName }) => fullName), ['Synthetic Calendar Nurse']);
  assert.deepEqual(calendar.json.personnel, [{ id: employee.id, fullName: 'Synthetic Calendar Nurse', active: true }]);
  assert.deepEqual(calendar.json.holidays, [{ date: '2026-11-01', name: 'Workspace holiday' }]);
  assert.equal(calendar.json.items[0].assignments[0].source, 'GENERATED');
  assert.deepEqual(calendar.json.items[0].warningCodes, ['UNVERIFIED_EXTERNAL']);
  await prisma.generationJob.update({ where: { jobId }, data: { result: { ...solverResult, tenantId: outsiderWorkspace.json.id } } });
  const rejectedSolver = await request(`/workspaces/${workspaceId}/schedules/calendar?year=2026&month=11`, 'GET', owner.token);
  assert.equal(rejectedSolver.json.items[0].assignments[0].source, 'MANUAL');
  assert.equal((await request(`/workspaces/${workspaceId}/schedules/calendar?year=2026&month=13`, 'GET', owner.token)).status, 400);
  assert.equal((await request(`/workspaces/${workspaceId}/schedules/calendar?year=2026&month=11`, 'GET')).status, 401);
  assert.equal((await request(`/workspaces/${outsiderWorkspace.json.id}/schedules/calendar?year=2026&month=11`, 'GET', owner.token)).status, 403);
  const publishedAfter = await prisma.scheduleRevision.findUniqueOrThrow({ where: { id: latest.id }, select: { status: true, version: true } });
  assert.deepEqual(publishedAfter, publishedSnapshot);
  assert.equal(await prisma.assignment.count({ where: { revisionId: latest.id } }), 1);

  await prisma.workspaceMembership.updateMany({ where: { userId: ownerRow.id, organizationId: workspaceId }, data: { role: 'VIEWER' } });
  const viewerCalendar = await request(`/workspaces/${workspaceId}/schedules/calendar?year=2026&month=11`, 'GET', owner.token);
  assert.equal(viewerCalendar.status, 200);
  assert.deepEqual(viewerCalendar.json.personnel, [{ id: employee.id, fullName: 'Synthetic Calendar Nurse', active: true }]);
  assert.equal(JSON.stringify(viewerCalendar.json.personnel).includes('Foreign Workspace Nurse'), false);
  assert.equal(JSON.stringify(viewerCalendar.json.personnel).includes('Inactive Calendar Doctor'), false);
});
