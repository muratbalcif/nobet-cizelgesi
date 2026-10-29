const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { Test } = require('@nestjs/testing');
const { randomUUID } = require('node:crypto');
const { PrismaClient } = require('@prisma/client');
const { AppModule } = require('../dist/app.module');
const { IDENTITY_EMAIL_SENDER } = require('../dist/modules/identity/application/identity-email-sender.port');
const { configureApi } = require('../dist/shared/http/configure-api');
const { checksumRuleSetSnapshot } = require('../dist/modules/policies/domain/rule-set-policy');
const { AUDIT_OUTBOX_WRITER } = require('../dist/modules/audit/application/audit-outbox.port');
const { PrismaAuditOutboxWriter } = require('../dist/modules/audit/infrastructure/prisma-audit-outbox-writer');

const prisma = new PrismaClient();
const generatedEmails = [];
const testEmails = new Set();
let failSnapshotAudit = false;
let app;
let base;
const workerToken = 'synthetic-worker-token-which-is-at-least-32-chars';
const encryptionKey = Buffer.alloc(32, 37).toString('base64');
const policy = {
  minimumRestMinutes: 660,
  maximumWorkMinutesPerRolling7Days: 2880,
  maximumConsecutiveShiftDays: 6,
  fairnessWeights: { weekend: 60, night: 40, holiday: 20, preference: 10 },
  requiredQualifications: [{ profession: 'NURSE', skillCode: 'ICU' }],
};
const emailSender = {
  async sendVerificationEmail(email, token) { generatedEmails.push({ email, token }); },
  async sendPasswordResetEmail() {},
};

async function request(path, method = 'GET', token, data, headers = {}) {
  const response = await fetch(base + path, {
    method,
    headers: { ...headers, ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(data === undefined ? {} : { 'Content-Type': 'application/json' }) },
    body: data === undefined ? undefined : JSON.stringify(data),
    signal: AbortSignal.timeout(5000),
  });
  return { status: response.status, json: await response.json() };
}

async function createOwner() {
  const email = `snapshot-owner-${randomUUID()}@example.test`;
  testEmails.add(email);
  const credentials = { email, password: 'correct-horse-battery-staple!' };
  assert.equal((await request('/auth/register', 'POST', undefined, credentials)).status, 202);
  const verification = generatedEmails.findLast((message) => message.email === email);
  assert.ok(verification);
  assert.equal((await request('/auth/verify-email', 'POST', undefined, { token: verification.token })).status, 200);
  const login = await request('/auth/login', 'POST', undefined, credentials);
  assert.equal(login.status, 200);
  return { email, token: login.json.accessToken };
}

before(async () => {
  const url = new URL(process.env.DATABASE_URL);
  assert.ok(['localhost', '127.0.0.1', '::1'].includes(url.hostname), 'solver snapshot integration requires loopback PostgreSQL');
  process.env.SOLVER_SNAPSHOT_ENCRYPTION_KEY = encryptionKey;
  process.env.SOLVER_SNAPSHOT_ENCRYPTION_KEY_ID = 'test-v1';
  process.env.SOLVER_SNAPSHOT_RETENTION_DAYS = '2';
  process.env.SOLVER_WORKER_TOKEN = workerToken;
  const testingModule = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(IDENTITY_EMAIL_SENDER).useValue(emailSender)
    .overrideProvider(AUDIT_OUTBOX_WRITER).useValue({
      async append(tx, record) {
        if (failSnapshotAudit && record.action === 'schedule.solver.snapshot.created') throw new Error('Synthetic audit failure');
        return new PrismaAuditOutboxWriter().append(tx, record);
      },
      async appendMany(tx, records) { return new PrismaAuditOutboxWriter().appendMany(tx, records); },
    })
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
    await prisma.solverInputSnapshot.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.assignment.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.shiftInstance.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.scheduleRevision.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.schedule.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.ruleSetVersion.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.ruleSet.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.shiftNeedRule.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.shiftType.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.leaveRequest.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.availability.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.employeeSkill.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.employee.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.department.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.auditEvent.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.outboxEvent.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.workspaceMembership.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.organization.deleteMany({ where: { id: { in: workspaceIds } } });
    await prisma.session.deleteMany({ where: { userId: { in: userIds } } });
  }
  if (userIds.length) await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await prisma.$disconnect();
});

test('generation stores an encrypted tenant snapshot that stays immutable after source edits', async () => {
  const { email, token } = await createOwner();
  const workspace = (await request('/workspaces', 'POST', token, { hospitalName: 'Synthetic Snapshot Hospital', unitName: 'Emergency' })).json;
  const user = await prisma.user.findUniqueOrThrow({ where: { email }, select: { id: true } });
  const membership = await prisma.workspaceMembership.findFirstOrThrow({ where: { organizationId: workspace.id, userId: user.id }, select: { organization: { select: { id: true } } } });
  const department = await prisma.department.create({ data: { organizationId: workspace.id, name: 'Emergency' }, select: { id: true } });
  const dates = nextWeekdayDates(2);
  const scheduleResponse = await request(`/workspaces/${workspace.id}/schedules`, 'POST', token, { departmentId: department.id, name: 'Synthetic Schedule', startDate: dates.start, endDate: dates.end });
  assert.equal(scheduleResponse.status, 201);
  const scheduleId = scheduleResponse.json.id;
  const revisionId = scheduleResponse.json.revisions[0].id;
  const employee = await prisma.employee.create({ data: { organizationId: workspace.id, departmentId: department.id, fullName: 'Synthetic Person Do Not Persist', profession: 'NURSE', fte: 0.8, skills: { create: [{ code: 'ICU' }] } }, include: { skills: true } });
  const shiftType = await prisma.shiftType.create({ data: { organizationId: workspace.id, code: 'DAY', name: 'Day', startMinute: 480, durationMinutes: 480, period: 'DAY' } });
  await prisma.shiftNeedRule.create({ data: { organizationId: workspace.id, shiftTypeId: shiftType.id, dayType: 'WEEKDAY', requiredCount: 1, profession: 'NURSE', requiredSkillCode: 'ICU' } });
  const ruleSet = await prisma.ruleSet.create({ data: { organizationId: workspace.id, currentVersion: 1 } });
  const rulesetVersion = await prisma.ruleSetVersion.create({ data: { organizationId: workspace.id, ruleSetId: ruleSet.id, version: 1, schemaVersion: 2, checksum: checksumRuleSetSnapshot(policy, 2), snapshot: policy, createdBy: user.id } });
  await prisma.scheduleRevision.update({ where: { id: revisionId }, data: { rulesetVersionId: rulesetVersion.id } });
  const shiftStart = new Date(`${dates.start}T08:00:00.000Z`);
  const shiftEnd = new Date(`${dates.start}T16:00:00.000Z`);
  const shift = await prisma.shiftInstance.create({ data: { organizationId: workspace.id, scheduleId, revisionId, shiftTypeId: shiftType.id, startsAt: shiftStart, endsAt: shiftEnd, requiredCount: 1, requiredSkillCode: 'ICU' } });
  await prisma.assignment.create({ data: { organizationId: workspace.id, revisionId, shiftId: shift.id, employeeId: employee.id, source: 'MANUAL' } });
  await prisma.leaveRequest.create({ data: { organizationId: workspace.id, employeeId: employee.id, startsAt: new Date(shiftStart.getTime() + 60 * 60_000), endsAt: new Date(shiftStart.getTime() + 2 * 60 * 60_000), status: 'APPROVED', leaveType: 'PERSONAL' } });
  await prisma.availability.create({ data: { organizationId: workspace.id, employeeId: employee.id, kind: 'UNAVAILABLE', startsAt: new Date(shiftEnd.getTime()), endsAt: new Date(shiftEnd.getTime() + 60 * 60_000) } });
  await prisma.availability.create({ data: { organizationId: workspace.id, employeeId: employee.id, kind: 'PREFERENCE', preferenceCode: 'NIGHT', weight: 4, startsAt: new Date(shiftEnd.getTime() + 60 * 60_000), endsAt: new Date(shiftEnd.getTime() + 2 * 60 * 60_000) } });
  const historyDate = new Date(shiftStart.getTime() - 14 * 24 * 60 * 60_000);
  const historySchedule = await prisma.schedule.create({ data: { organizationId: workspace.id, departmentId: department.id, name: 'Synthetic History', startDate: utcDate(historyDate), endDate: utcDate(historyDate), status: 'PUBLISHED' } });
  const historyRevision = await prisma.scheduleRevision.create({ data: { organizationId: workspace.id, scheduleId: historySchedule.id, revisionNumber: 1, status: 'PUBLISHED', version: 1, startDate: utcDate(historyDate), endDate: utcDate(historyDate), publishedAt: new Date() } });
  const nightType = await prisma.shiftType.create({ data: { organizationId: workspace.id, code: 'NIGHT', name: 'Night', startMinute: 1140, durationMinutes: 720, period: 'NIGHT' } });
  const historyStart = new Date(`${historyDate.toISOString().slice(0, 10)}T19:00:00.000Z`);
  const historyShift = await prisma.shiftInstance.create({ data: { organizationId: workspace.id, scheduleId: historySchedule.id, revisionId: historyRevision.id, shiftTypeId: nightType.id, startsAt: historyStart, endsAt: new Date(historyStart.getTime() + 12 * 60 * 60_000), requiredCount: 1 } });
  await prisma.assignment.create({ data: { organizationId: workspace.id, revisionId: historyRevision.id, shiftId: historyShift.id, employeeId: employee.id, source: 'GENERATED' } });

  failSnapshotAudit = true;
  const rolledBack = await request(`/workspaces/${workspace.id}/schedules/${scheduleId}/revisions/${revisionId}/solver-snapshots`, 'POST', token, { expectedVersion: 1 });
  failSnapshotAudit = false;
  assert.equal(rolledBack.status, 500);
  assert.equal(await prisma.solverInputSnapshot.count({ where: { organizationId: workspace.id } }), 0);
  const draftAfterRollback = await prisma.scheduleRevision.findUniqueOrThrow({ where: { id: revisionId } });
  assert.equal(draftAfterRollback.status, 'DRAFT');
  assert.equal(draftAfterRollback.version, 1);

  const created = await request(`/workspaces/${workspace.id}/schedules/${scheduleId}/revisions/${revisionId}/solver-snapshots`, 'POST', token, { expectedVersion: 1 });
  assert.equal(created.status, 201, JSON.stringify(created.json));
  assert.match(created.json.snapshotHash, /^sha256:[a-f0-9]{64}$/u);
  const row = await prisma.solverInputSnapshot.findUniqueOrThrow({ where: { jobId: created.json.jobId } });
  assert.ok(!row.ciphertext.includes('Synthetic Person Do Not Persist'));
  assert.notEqual(row.ciphertext, Buffer.from(JSON.stringify({ fullName: employee.fullName })).toString('base64'));

  const read = await request(`/internal/solver-snapshots/${created.json.jobId}/read`, 'POST', undefined, { snapshotHash: created.json.snapshotHash }, { Authorization: `Bearer ${workerToken}` });
  assert.equal(read.status, 201, JSON.stringify(read.json));
  assert.equal(read.json.tenantId, workspace.id);
  assert.equal(read.json.scheduleId, scheduleId);
  assert.equal(read.json.revisionId, revisionId);
  assert.equal(read.json.snapshotHash, created.json.snapshotHash);
  assert.equal(JSON.stringify(read.json).includes(employee.fullName), false);
  assert.equal(read.json.employees[0].fte, 0.8);
  assert.equal(read.json.approvedAbsences.length, 1);
  assert.equal(read.json.approvedAbsences[0].employeeId, employee.id);
  assert.equal(read.json.unavailablePeriods.length, 1);
  assert.equal(read.json.preferences[0].weight, 4);
  assert.deepEqual(read.json.lockedAssignments, [{ employeeId: employee.id, shiftId: shift.id }]);
  assert.equal(read.json.historicalWorkload[0].workMinutes, 720);
  assert.equal(read.json.historicalWorkload[0].nightMinutes, 720);
  assert.equal(JSON.stringify(read.json).includes('PERSONAL'), false);
  assert.equal((await prisma.schedule.findUniqueOrThrow({ where: { id: scheduleId } })).status, 'GENERATING');
  assert.equal(await prisma.outboxEvent.count({ where: { organizationId: workspace.id, eventType: 'solver.snapshot.created', aggregateId: revisionId } }), 1);
  const immutableRead = JSON.stringify(read.json);

  await prisma.employeeSkill.updateMany({ where: { employeeId: employee.id }, data: { code: 'UPDATED_AFTER_SNAPSHOT' } });
  const secondRead = await request(`/internal/solver-snapshots/${created.json.jobId}/read`, 'POST', undefined, { snapshotHash: created.json.snapshotHash }, { Authorization: `Bearer ${workerToken}` });
  assert.equal(secondRead.status, 201);
  assert.equal(JSON.stringify(secondRead.json), immutableRead);

  const wrongHash = await request(`/internal/solver-snapshots/${created.json.jobId}/read`, 'POST', undefined, { snapshotHash: `sha256:${'0'.repeat(64)}` }, { Authorization: `Bearer ${workerToken}` });
  assert.equal(wrongHash.status, 404);
  const wrongToken = await request(`/internal/solver-snapshots/${created.json.jobId}/read`, 'POST', undefined, { snapshotHash: created.json.snapshotHash }, { Authorization: 'Bearer invalid' });
  assert.equal(wrongToken.status, 401);
  const otherWorkspace = await request(`/workspaces/${randomUUID()}/schedules/${scheduleId}/revisions/${revisionId}/solver-snapshots`, 'POST', token, { expectedVersion: 1 });
  assert.equal(otherWorkspace.status, 403);
  const foreign = await createOwner();
  const foreignWorkspace = await request('/workspaces', 'POST', foreign.token, { hospitalName: 'Synthetic Other Hospital', unitName: 'Emergency' });
  assert.equal(foreignWorkspace.status, 201);
  const foreignRead = await request(`/workspaces/${foreignWorkspace.json.id}/schedules/${scheduleId}/revisions/${revisionId}/solver-snapshots`, 'POST', foreign.token, { expectedVersion: 1 });
  assert.equal(foreignRead.status, 404);
  assert.equal(await prisma.solverInputSnapshot.count({ where: { organizationId: workspace.id } }), 1);
  const viewer = await createOwner();
  const viewerUser = await prisma.user.findUniqueOrThrow({ where: { email: viewer.email }, select: { id: true } });
  await prisma.workspaceMembership.create({ data: { organizationId: workspace.id, userId: viewerUser.id, role: 'VIEWER' } });
  const viewerDenied = await request(`/workspaces/${workspace.id}/schedules/${scheduleId}/revisions/${revisionId}/solver-snapshots`, 'POST', viewer.token, { expectedVersion: 2 });
  assert.equal(viewerDenied.status, 403);

  await assert.rejects(
    prisma.solverInputSnapshot.update({ where: { jobId: created.json.jobId }, data: { expiresAt: new Date(Date.now() - 60_000) } }),
    /SOLVER_INPUT_SNAPSHOT_IMMUTABLE/u,
  );
  const snapshotStore = app.get('SOLVER_SNAPSHOT_STORE');
  assert.equal(await snapshotStore.deleteExpired(new Date(Date.now() + 3 * 24 * 60 * 60 * 1000)), 1);
  const expiredRead = await request(`/internal/solver-snapshots/${created.json.jobId}/read`, 'POST', undefined, { snapshotHash: created.json.snapshotHash }, { Authorization: `Bearer ${workerToken}` });
  assert.equal(expiredRead.status, 404);
});

test('stale revision version and published revision cannot create snapshots', async () => {
  const { email, token } = await createOwner();
  const workspace = (await request('/workspaces', 'POST', token, { hospitalName: 'Synthetic Stale Hospital', unitName: 'Emergency' })).json;
  const user = await prisma.user.findUniqueOrThrow({ where: { email }, select: { id: true } });
  const department = await prisma.department.create({ data: { organizationId: workspace.id, name: 'Emergency' }, select: { id: true } });
  const schedule = await prisma.schedule.create({ data: { organizationId: workspace.id, departmentId: department.id, name: 'Stale test', startDate: new Date('2026-11-02T00:00:00.000Z'), endDate: new Date('2026-11-02T00:00:00.000Z'), revisions: { create: { revisionNumber: 1, status: 'DRAFT', version: 2, startDate: new Date('2026-11-02T00:00:00.000Z'), endDate: new Date('2026-11-02T00:00:00.000Z') } } }, include: { revisions: true } });
  const stale = await request(`/workspaces/${workspace.id}/schedules/${schedule.id}/revisions/${schedule.revisions[0].id}/solver-snapshots`, 'POST', token, { expectedVersion: 1 });
  assert.equal(stale.status, 409);
  await prisma.scheduleRevision.update({ where: { id: schedule.revisions[0].id }, data: { status: 'PUBLISHED', publishedAt: new Date() } });
  const published = await request(`/workspaces/${workspace.id}/schedules/${schedule.id}/revisions/${schedule.revisions[0].id}/solver-snapshots`, 'POST', token, { expectedVersion: 2 });
  assert.equal(published.status, 409);
  assert.equal(await prisma.solverInputSnapshot.count({ where: { organizationId: workspace.id } }), 0);
  assert.ok(user.id);
});

function nextWeekdayDates(daysAhead) {
  const start = new Date();
  start.setUTCHours(0, 0, 0, 0);
  start.setUTCDate(start.getUTCDate() + daysAhead);
  while (start.getUTCDay() === 0 || start.getUTCDay() === 6) start.setUTCDate(start.getUTCDate() + 1);
  const end = new Date(start);
  end.setUTCDate(end.getUTCDate() + 2);
  return { start: start.toISOString().slice(0, 10), end: end.toISOString().slice(0, 10) };
}

function utcDate(date) {
  return new Date(`${date.toISOString().slice(0, 10)}T00:00:00.000Z`);
}
