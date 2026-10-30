const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { Test } = require('@nestjs/testing');
const { randomUUID } = require('node:crypto');
const { PrismaClient } = require('@prisma/client');
const { AppModule } = require('../dist/app.module');
const { IDENTITY_EMAIL_SENDER } = require('../dist/modules/identity/application/identity-email-sender.port');
const { AUDIT_OUTBOX_WRITER } = require('../dist/modules/audit/application/audit-outbox.port');
const { PrismaAuditOutboxWriter } = require('../dist/modules/audit/infrastructure/prisma-audit-outbox-writer');
const { PrismaScheduleRevisionPersistence } = require('../dist/modules/scheduling/infrastructure/prisma-schedule-revision-persistence');
const { checksumRuleSetSnapshot } = require('../dist/modules/policies/domain/rule-set-policy');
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

function hasApiCode(error, code) {
  const response = error?.getResponse?.();
  return (typeof response === 'string' ? response : response?.message ?? error?.message) === code;
}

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
    await prisma.department.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.organization.deleteMany({ where: { id: { in: workspaceIds } } });
  }
  if (userIds.length) await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  if (testEmails.size) await prisma.authRateLimitBucket.deleteMany({ where: { subjectHash: { in: [...testEmails].map(hashRateLimitSubject).concat(hashRateLimitSubject('ip:127.0.0.1')) } } });
  await prisma.$disconnect();
});

test('published schedule revision stays immutable, forks into a new revision and rejects concurrent stale writes', async () => {
  const ownerToken = await createOwner('revision-owner');
  const schedulerToken = await createOwner('revision-scheduler');
  const viewerToken = await createOwner('revision-viewer');
  const foreignToken = await createOwner('revision-foreign');
  const ownerEmail = [...testEmails].find((email) => email.startsWith('revision-owner-'));
  const owner = await prisma.user.findUniqueOrThrow({ where: { email: ownerEmail }, select: { id: true } });
  const workspaceId = await createWorkspace(ownerToken, 'Synthetic Revision Hospital');
  const foreignWorkspaceId = await createWorkspace(foreignToken, 'Synthetic Foreign Hospital');
  const schedulerEmail = [...testEmails].find((email) => email.startsWith('revision-scheduler-'));
  const scheduler = await prisma.user.findUniqueOrThrow({ where: { email: schedulerEmail }, select: { id: true } });
  await prisma.workspaceMembership.create({ data: { userId: scheduler.id, organizationId: workspaceId, role: 'SCHEDULER' } });
  const viewerEmail = [...testEmails].find((email) => email.startsWith('revision-viewer-'));
  const viewer = await prisma.user.findUniqueOrThrow({ where: { email: viewerEmail }, select: { id: true } });
  await prisma.workspaceMembership.create({ data: { userId: viewer.id, organizationId: workspaceId, role: 'VIEWER' } });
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
  const ruleSet = await prisma.ruleSet.create({ data: { organizationId: workspaceId } });
  const ruleSnapshot = { minimumRestMinutes: 660, maximumWorkMinutesPerRolling7Days: 2880, maximumConsecutiveShiftDays: 3,
    fairnessWeights: { weekend: 0, night: 0 }, requiredQualifications: [] };
  const ruleVersion = await prisma.ruleSetVersion.create({ data: { organizationId: workspaceId, ruleSetId: ruleSet.id, version: 1,
    schemaVersion: 1, checksum: checksumRuleSetSnapshot(ruleSnapshot, 1), snapshot: ruleSnapshot, createdBy: owner.id } });
  await prisma.ruleSet.update({ where: { id: ruleSet.id }, data: { currentVersion: 1 } });
  await prisma.shiftNeedRule.create({ data: { organizationId: workspaceId, shiftTypeId: shiftType.id, dayType: 'WEEKDAY', weekday: 1,
    requiredCount: 1, profession: 'NURSE' } });
  await prisma.scheduleRevision.update({ where: { id: first.id }, data: { rulesetVersionId: ruleVersion.id } });

  assert.equal((await request(`/workspaces/${workspaceId}/schedules/${scheduleId}/revisions/${first.id}/transitions`, 'POST', ownerToken, { expectedVersion: 1, status: 'READY' })).json.version, 2);
  assert.equal((await request(`/workspaces/${workspaceId}/schedules/${scheduleId}/revisions/${first.id}/publish`, 'POST', schedulerToken, { expectedVersion: 2 })).status, 403);
  const publishPath = `/workspaces/${workspaceId}/schedules/${scheduleId}/revisions/${first.id}/publish`;
  assert.equal((await request(publishPath, 'POST', foreignToken, { expectedVersion: 2, idempotencyKey: randomUUID() })).status, 403);
  const idempotencyKey = randomUUID();
  const concurrentPublish = await Promise.all([
    request(publishPath, 'POST', ownerToken, { expectedVersion: 2, idempotencyKey }),
    request(publishPath, 'POST', ownerToken, { expectedVersion: 2, idempotencyKey }),
  ]);
  assert.deepEqual(concurrentPublish.map(({ status }) => status), [201, 201], 'concurrent same-key publication returns the committed result');
  assert.deepEqual(concurrentPublish.map(({ json }) => json.version), [3, 3]);
  assert.equal((await request(publishPath, 'POST', ownerToken, { expectedVersion: 2, idempotencyKey })).json.version, 3, 'same key replays without a second publication');
  const publishedEvents = await prisma.auditEvent.count({ where: { organizationId: workspaceId, action: 'schedule.revision.published', aggregateId: first.id } });
  const publishedOutbox = await prisma.outboxEvent.count({ where: { organizationId: workspaceId, eventType: 'schedule.revision.published', aggregateId: first.id } });
  assert.equal(publishedEvents, 1);
  assert.equal(publishedOutbox, 1);
  const publicationAudit = await prisma.auditEvent.findFirst({ where: { organizationId: workspaceId, action: 'schedule.revision.published', aggregateId: first.id } });
  assert.equal(publicationAudit.payload.officialAdministrativeApproval, 'NOT_ASSERTED');
  assert.equal((await request(publishPath, 'POST', ownerToken, { expectedVersion: 3, idempotencyKey: randomUUID() })).status, 409);

  const currentDataSchedule = await request(`/workspaces/${workspaceId}/schedules`, 'POST', ownerToken, {
    departmentId: department.id, name: 'Current-data revalidation', startDate: '2026-11-01', endDate: '2026-11-30',
  });
  assert.equal(currentDataSchedule.status, 201);
  const currentDataRevision = currentDataSchedule.json.revisions[0];
  assert.equal((await request(`/workspaces/${workspaceId}/schedules/${currentDataSchedule.json.id}/revisions/${currentDataRevision.id}/publish`,
    'POST', ownerToken, { expectedVersion: 1, idempotencyKey })).status, 409, 'an idempotency key cannot target another revision');
  const secondEmployee = await prisma.employee.create({ data: { organizationId: workspaceId, departmentId: department.id, fullName: 'Synthetic second person', profession: 'NURSE' } });
  const secondShift = await prisma.shiftInstance.create({ data: { organizationId: workspaceId, scheduleId: currentDataSchedule.json.id,
    revisionId: currentDataRevision.id, shiftTypeId: shiftType.id, startsAt: new Date('2026-11-02T08:00:00Z'),
    endsAt: new Date('2026-11-02T16:00:00Z'), requiredCount: 1 } });
  await prisma.assignment.create({ data: { organizationId: workspaceId, revisionId: currentDataRevision.id,
    shiftId: secondShift.id, employeeId: secondEmployee.id } });
  await prisma.scheduleRevision.update({ where: { id: currentDataRevision.id }, data: { rulesetVersionId: ruleVersion.id } });
  assert.equal((await request(`/workspaces/${workspaceId}/schedules/${currentDataSchedule.json.id}/revisions/${currentDataRevision.id}/transitions`,
    'POST', ownerToken, { expectedVersion: 1, status: 'READY' })).status, 201);
  const publishedBeforeRejectedUpdate = await prisma.schedule.findUniqueOrThrow({
    where: { id_organizationId: { id: currentDataSchedule.json.id, organizationId: workspaceId } },
    select: { currentPublishedRevisionId: true },
  });
  await prisma.leaveRequest.create({ data: { organizationId: workspaceId, employeeId: secondEmployee.id,
    startsAt: new Date('2026-11-02T10:00:00Z'), endsAt: new Date('2026-11-02T12:00:00Z'), status: 'APPROVED' } });
  const stalePublish = await request(`/workspaces/${workspaceId}/schedules/${currentDataSchedule.json.id}/revisions/${currentDataRevision.id}/publish`,
    'POST', ownerToken, { expectedVersion: 2, idempotencyKey: randomUUID() });
  assert.equal(stalePublish.status, 409, 'a newly approved overlapping leave blocks publication');
  assert.equal((await prisma.scheduleRevision.findUniqueOrThrow({ where: { id: currentDataRevision.id } })).status, 'READY');
  assert.equal((await prisma.schedule.findUniqueOrThrow({
    where: { id_organizationId: { id: currentDataSchedule.json.id, organizationId: workspaceId } },
    select: { currentPublishedRevisionId: true },
  })).currentPublishedRevisionId, publishedBeforeRejectedUpdate.currentPublishedRevisionId);
  await prisma.leaveRequest.updateMany({ where: { organizationId: workspaceId, employeeId: secondEmployee.id }, data: { status: 'REJECTED' } });
  const externalPerson = await prisma.externalPerson.create({ data: { organizationId: workspaceId, displayName: 'Unverified synthetic cover' } });
  await prisma.temporaryStaffingRequest.create({ data: { organizationId: workspaceId, externalPersonId: externalPerson.id,
    sourceUnitLabel: 'Synthetic source unit', startsAt: new Date('2026-11-02T08:00:00Z'), endsAt: new Date('2026-11-02T16:00:00Z'),
    reason: 'EMERGENCY_COVER', requestedBy: owner.id, status: 'UNVERIFIED_EXTERNAL' } });
  const unverifiedPublish = await request(`/workspaces/${workspaceId}/schedules/${currentDataSchedule.json.id}/revisions/${currentDataRevision.id}/publish`,
    'POST', ownerToken, { expectedVersion: 2, idempotencyKey: randomUUID() });
  assert.equal(unverifiedPublish.status, 409, 'an unresolved ADR-009 external staffing warning blocks publication');
  await prisma.temporaryStaffingRequest.updateMany({ where: { organizationId: workspaceId, externalPersonId: externalPerson.id }, data: { status: 'CANCELLED' } });

  const rollbackSchedule = await request(`/workspaces/${workspaceId}/schedules`, 'POST', ownerToken, {
    departmentId: department.id, name: 'Audit rollback', startDate: '2026-11-01', endDate: '2026-11-30',
  });
  const rollbackRevision = rollbackSchedule.json.revisions[0];
  const rollbackEmployee = await prisma.employee.create({ data: { organizationId: workspaceId, departmentId: department.id,
    fullName: 'Synthetic rollback person', profession: 'NURSE' } });
  const rollbackShift = await prisma.shiftInstance.create({ data: { organizationId: workspaceId, scheduleId: rollbackSchedule.json.id,
    revisionId: rollbackRevision.id, shiftTypeId: shiftType.id, startsAt: new Date('2026-11-02T08:00:00Z'),
    endsAt: new Date('2026-11-02T16:00:00Z'), requiredCount: 1 } });
  await prisma.assignment.create({ data: { organizationId: workspaceId, revisionId: rollbackRevision.id,
    shiftId: rollbackShift.id, employeeId: rollbackEmployee.id } });
  await prisma.scheduleRevision.update({ where: { id: rollbackRevision.id }, data: { rulesetVersionId: ruleVersion.id, status: 'READY', version: 2 } });
  const writerThatFailsAfterAppend = { append: async (tx, event) => {
    await new PrismaAuditOutboxWriter().append(tx, event);
    throw new Error('SIMULATED_AUDIT_FAILURE');
  } };
  const failingPersistence = new PrismaScheduleRevisionPersistence(prisma, writerThatFailsAfterAppend);
  await assert.rejects(failingPersistence.publishRevision(workspaceId, rollbackSchedule.json.id, rollbackRevision.id, 2,
    randomUUID(), { actorId: owner.id, correlationId: randomUUID(), requestId: randomUUID(), eventId: randomUUID() }), /SIMULATED_AUDIT_FAILURE/u);
  assert.equal((await prisma.scheduleRevision.findUniqueOrThrow({ where: { id: rollbackRevision.id } })).status, 'READY');
  assert.equal((await prisma.schedule.findUniqueOrThrow({ where: { id_organizationId: { id: rollbackSchedule.json.id, organizationId: workspaceId } } })).currentPublishedRevisionId, first.id);
  assert.equal(await prisma.auditEvent.count({ where: { organizationId: workspaceId, aggregateId: rollbackRevision.id, action: 'schedule.revision.published' } }), 0);
  assert.equal(await prisma.outboxEvent.count({ where: { organizationId: workspaceId, aggregateId: rollbackRevision.id, eventType: 'schedule.revision.published' } }), 0);
  const publishedBefore = await prisma.scheduleRevision.findUniqueOrThrow({ where: { id: first.id }, include: { shifts: { include: { assignments: true } } } });
  assert.equal((await prisma.schedule.findUniqueOrThrow({ where: { id: scheduleId } })).currentPublishedRevisionId, first.id);
  assert.equal((await request(`/workspaces/${workspaceId}/schedules/${scheduleId}/revisions/${first.id}`, 'PATCH', ownerToken, { expectedVersion: 3, startDate: '2026-11-02', endDate: '2026-11-30' })).status, 409);

  const fork = await request(`/workspaces/${workspaceId}/schedules/${scheduleId}/revisions`, 'POST', ownerToken, { sourceRevisionId: first.id, expectedVersion: 3 });
  assert.equal(fork.status, 201);
  assert.equal(fork.json.status, 'DRAFT');
  assert.equal(fork.json.revisionNumber, 4);
  assert.equal(fork.json.parentRevisionId, first.id);
  assert.equal(fork.json.shifts.length, 1);
  assert.equal(fork.json.shifts[0].logicalShiftId, publishedBefore.shifts[0].logicalShiftId);
  assert.equal(fork.json.shifts[0].revisionId, fork.json.id);
  assert.equal(fork.json.shifts[0].assignments.length, 1);
  assert.equal(fork.json.shifts[0].assignments[0].revisionId, fork.json.id);
  const newestPage = await request(`/workspaces/${workspaceId}/schedules/${scheduleId}/revisions?page=1&pageSize=1`, 'GET', ownerToken);
  const olderPage = await request(`/workspaces/${workspaceId}/schedules/${scheduleId}/revisions?page=4&pageSize=1`, 'GET', ownerToken);
  assert.deepEqual(newestPage.json.items.map(({ id }) => id), [fork.json.id]);
  assert.deepEqual(olderPage.json.items.map(({ id }) => id), [first.id]);
  assert.deepEqual(newestPage.json.pagination, { page: 1, pageSize: 1, totalItems: 4, totalPages: 4 });
  assert.deepEqual({
    createdBy: olderPage.json.items[0].createdBy,
    updatedBy: olderPage.json.items[0].updatedBy,
    snapshotHash: olderPage.json.items[0].snapshotHash,
    generationJobId: olderPage.json.items[0].generationJobId,
    changeSummary: olderPage.json.items[0].changeSummary,
  }, {
    createdBy: owner.id,
    updatedBy: owner.id,
    snapshotHash: null,
    generationJobId: null,
    changeSummary: { addedShifts: 1, removedShifts: 0, changedShifts: 0, addedAssignments: 1, removedAssignments: 0, changedAssignments: 0, totalChanges: 2 },
  });
  const foreignDepartment = await prisma.department.create({ data: { organizationId: foreignWorkspaceId, name: `Foreign revision ${randomUUID()}` } });
  const foreignSchedule = await request(`/workspaces/${foreignWorkspaceId}/schedules`, 'POST', foreignToken, {
    departmentId: foreignDepartment.id, name: 'Foreign synthetic schedule', startDate: '2026-11-01', endDate: '2026-11-30',
  });
  assert.equal(foreignSchedule.status, 201);
  const comparePath = `/workspaces/${workspaceId}/schedules/${scheduleId}/revisions/compare?baseRevisionId=${first.id}&targetRevisionId=${fork.json.id}`;
  const initialDiff = await request(comparePath, 'GET', ownerToken);
  assert.equal(initialDiff.status, 200);
  assert.deepEqual(initialDiff.json.summary, {
    addedShifts: 0, removedShifts: 0, changedShifts: 0,
    addedAssignments: 0, removedAssignments: 0, changedAssignments: 0, totalChanges: 0,
  });
  assert.equal((await request(comparePath, 'GET', viewerToken)).status, 200, 'viewer may read revision comparisons');
  assert.equal((await request(`/workspaces/${workspaceId}/schedules/${scheduleId}/revisions`, 'POST', viewerToken, {
    sourceRevisionId: first.id, expectedVersion: 3,
  })).status, 403, 'viewer cannot create a revision');
  const foreignRevisionDiff = await request(
    `/workspaces/${workspaceId}/schedules/${scheduleId}/revisions/compare?baseRevisionId=${first.id}&targetRevisionId=${foreignSchedule.json.revisions[0].id}`,
    'GET', ownerToken,
  );
  assert.equal(foreignRevisionDiff.status, 404);
  assert.equal((await request(`/workspaces/${workspaceId}/schedules/${scheduleId}/revisions/compare?baseRevisionId=${first.id}&targetRevisionId=${first.id}`, 'GET', ownerToken)).status, 400);

  const path = `/workspaces/${workspaceId}/schedules/${scheduleId}/revisions/${fork.json.id}`;
  const concurrent = await Promise.all([
    request(path, 'PATCH', ownerToken, { expectedVersion: 1, startDate: '2026-11-01', endDate: '2026-11-29' }),
    request(path, 'PATCH', ownerToken, { expectedVersion: 1, startDate: '2026-11-01', endDate: '2026-11-28' }),
  ]);
  assert.deepEqual(concurrent.map(({ status }) => status).sort(), [200, 409]);
  assert.equal((await request(path, 'PATCH', ownerToken, { expectedVersion: 1, startDate: '2026-11-01', endDate: '2026-11-27' })).status, 409);

  const assignmentPath = `${path}/assignments`;
  const sourceAssignment = fork.json.shifts[0].assignments[0];
  const removedAssignment = await request(assignmentPath, 'PATCH', ownerToken, {
    expectedVersion: 2, operation: 'REMOVE', shiftId: fork.json.shifts[0].id, employeeId: sourceAssignment.employeeId,
  });
  assert.equal(removedAssignment.status, 200);
  assert.equal(removedAssignment.json.status, 'DRAFT');
  assert.equal(removedAssignment.json.version, 3);
  assert.equal(removedAssignment.json.shifts[0].assignments.length, 0);
  const viewerMutation = await request(assignmentPath, 'PATCH', viewerToken, {
    expectedVersion: 3, operation: 'REMOVE', shiftId: fork.json.shifts[0].id, employeeId: sourceAssignment.employeeId,
  });
  assert.equal(viewerMutation.status, 403);
  const tenantInput = await request(assignmentPath, 'PATCH', ownerToken, {
    expectedVersion: 3, operation: 'ASSIGN', shiftId: fork.json.shifts[0].id,
    employeeId: sourceAssignment.employeeId, organizationId: foreignWorkspaceId,
  });
  assert.equal(tenantInput.status, 400);
  const reassigned = await request(assignmentPath, 'PATCH', schedulerToken, {
    expectedVersion: 3, operation: 'ASSIGN', shiftId: fork.json.shifts[0].id, employeeId: sourceAssignment.employeeId,
  });
  assert.equal(reassigned.status, 200);
  assert.equal(reassigned.json.version, 4);
  assert.equal(reassigned.json.shifts[0].assignments[0].employeeId, sourceAssignment.employeeId);

  const publishedAfter = await prisma.scheduleRevision.findUniqueOrThrow({ where: { id: first.id }, include: { shifts: { include: { assignments: true } } } });
  assert.equal(publishedAfter.status, 'PUBLISHED');
  assert.equal(publishedAfter.version, publishedBefore.version);
  assert.equal(publishedAfter.startDate.toISOString(), publishedBefore.startDate.toISOString());
  assert.equal(publishedAfter.shifts[0].id, publishedBefore.shifts[0].id);
  assert.equal(publishedAfter.shifts[0].assignments[0].id, publishedBefore.shifts[0].assignments[0].id);
  assert.equal((await prisma.scheduleRevision.findUniqueOrThrow({ where: { id: fork.json.id } })).version, 4);
  assert.equal((await request(`/workspaces/${workspaceId}/schedules/${scheduleId}`, 'GET', foreignToken)).status, 403);
  assert.equal((await request(`/workspaces/${foreignWorkspaceId}/schedules/${scheduleId}`, 'GET', ownerToken)).status, 403);
  assert.equal(await prisma.scheduleRevision.count({ where: { scheduleId } }), 4);
  assert.ok(await prisma.auditEvent.count({ where: { organizationId: workspaceId, action: { startsWith: 'schedule.' } } }) >= 5);
});

test('schedule assignment persistence adds, removes and replaces assignments with versioned audit events', async () => {
  const ownerToken = await createOwner('assignment-owner');
  const ownerEmail = [...testEmails].find((email) => email.startsWith('assignment-owner-'));
  const owner = await prisma.user.findUniqueOrThrow({ where: { email: ownerEmail }, select: { id: true } });
  const workspaceId = await createWorkspace(ownerToken, 'Synthetic Assignment Hospital');
  const department = await prisma.department.create({ data: { organizationId: workspaceId, name: `Assignment ${randomUUID()}` } });
  const scheduleResponse = await request(`/workspaces/${workspaceId}/schedules`, 'POST', ownerToken, {
    departmentId: department.id, name: 'Assignment roster', startDate: '2026-11-01', endDate: '2026-11-30',
  });
  assert.equal(scheduleResponse.status, 201);
  const scheduleId = scheduleResponse.json.id;
  const revision = scheduleResponse.json.revisions[0];
  const firstEmployee = await prisma.employee.create({ data: { organizationId: workspaceId, departmentId: department.id, fullName: 'Synthetic nurse one', profession: 'NURSE' } });
  const secondEmployee = await prisma.employee.create({ data: { organizationId: workspaceId, departmentId: department.id, fullName: 'Synthetic nurse two', profession: 'NURSE' } });
  const unqualifiedEmployee = await prisma.employee.create({ data: { organizationId: workspaceId, departmentId: department.id, fullName: 'Synthetic nurse without ICU', profession: 'NURSE' } });
  const inactiveEmployee = await prisma.employee.create({ data: { organizationId: workspaceId, departmentId: department.id, fullName: 'Synthetic inactive nurse', profession: 'NURSE', active: false } });
  await prisma.employeeSkill.createMany({ data: [firstEmployee, secondEmployee].map(({ id }) => ({ organizationId: workspaceId, employeeId: id, code: 'ICU' })) });
  const foreignToken = await createOwner('assignment-foreign');
  const foreignWorkspaceId = await createWorkspace(foreignToken, 'Synthetic Foreign Assignment Hospital');
  const foreignDepartment = await prisma.department.create({ data: { organizationId: foreignWorkspaceId, name: `Foreign assignment ${randomUUID()}` } });
  const foreignEmployee = await prisma.employee.create({ data: { organizationId: foreignWorkspaceId, departmentId: foreignDepartment.id, fullName: 'Foreign synthetic employee', profession: 'NURSE' } });
  const shiftType = await prisma.shiftType.create({ data: { organizationId: workspaceId, code: `A${randomUUID().slice(0, 7).toUpperCase()}`, name: 'Assignment shift', startMinute: 480, durationMinutes: 480 } });
  const shift = await prisma.shiftInstance.create({ data: {
    organizationId: workspaceId, scheduleId, revisionId: revision.id, shiftTypeId: shiftType.id,
    startsAt: new Date('2026-11-02T08:00:00Z'), endsAt: new Date('2026-11-02T16:00:00Z'), requiredCount: 2, requiredSkillCode: 'ICU',
  } });
  const rules = { minimumRestMinutes: 720, maximumWorkMinutesPerRolling7Days: 10080, maximumConsecutiveShiftDays: 14,
    fairnessWeights: { weekend: 0, night: 0, holiday: 0, preference: 0 }, requiredQualifications: [] };
  const ruleSet = await prisma.ruleSet.create({ data: { organizationId: workspaceId, currentVersion: 1 } });
  const ruleSetVersion = await prisma.ruleSetVersion.create({ data: {
    organizationId: workspaceId, ruleSetId: ruleSet.id, version: 1, schemaVersion: 2,
    checksum: checksumRuleSetSnapshot(rules, 2), snapshot: rules, createdBy: owner.id,
  } });
  await prisma.scheduleRevision.update({ where: { id: revision.id }, data: { rulesetVersionId: ruleSetVersion.id } });
  const persistence = new PrismaScheduleRevisionPersistence(prisma, new PrismaAuditOutboxWriter());
  const audit = { actorId: owner.id, correlationId: randomUUID(), requestId: randomUUID(), eventId: randomUUID() };
  const command = (expectedVersion, operation, employeeId, replacementEmployeeId) => ({
    expectedVersion, operation, shiftId: shift.id, employeeId,
    ...(replacementEmployeeId ? { replacementEmployeeId } : {}),
  });

  const assigned = await persistence.changeAssignments(workspaceId, scheduleId, revision.id,
    command(1, 'ASSIGN', firstEmployee.id), audit);
  assert.equal(assigned.version, 2);
  assert.equal(assigned.shifts[0].assignments.length, 1);
  const secondAssigned = await persistence.changeAssignments(workspaceId, scheduleId, revision.id,
    command(2, 'ASSIGN', secondEmployee.id), { ...audit, eventId: randomUUID() });
  assert.equal(secondAssigned.version, 3);
  assert.equal(secondAssigned.shifts[0].assignments.length, 2);
  const removed = await persistence.changeAssignments(workspaceId, scheduleId, revision.id,
    command(3, 'REMOVE', firstEmployee.id), { ...audit, eventId: randomUUID() });
  assert.equal(removed.version, 4);
  assert.deepEqual(removed.shifts[0].assignments.map(({ employeeId }) => employeeId), [secondEmployee.id]);
  const replaced = await persistence.changeAssignments(workspaceId, scheduleId, revision.id,
    command(4, 'REPLACE', secondEmployee.id, firstEmployee.id), { ...audit, eventId: randomUUID() });
  assert.equal(replaced.version, 5);
  assert.deepEqual(replaced.shifts[0].assignments.map(({ employeeId }) => employeeId), [firstEmployee.id]);

  await assert.rejects(persistence.changeAssignments(workspaceId, scheduleId, revision.id,
    command(5, 'ASSIGN', unqualifiedEmployee.id), { ...audit, eventId: randomUUID() }), (error) => hasApiCode(error, 'EMPLOYEE_SKILL_REQUIRED'));
  await assert.rejects(persistence.changeAssignments(workspaceId, scheduleId, revision.id,
    command(5, 'ASSIGN', inactiveEmployee.id), { ...audit, eventId: randomUUID() }), (error) => hasApiCode(error, 'EMPLOYEE_NOT_FOUND'));
  await assert.rejects(persistence.changeAssignments(workspaceId, scheduleId, revision.id,
    command(5, 'ASSIGN', foreignEmployee.id), { ...audit, eventId: randomUUID() }), (error) => hasApiCode(error, 'EMPLOYEE_NOT_FOUND'));
  await assert.rejects(persistence.changeAssignments(workspaceId, scheduleId, revision.id,
    command(5, 'ASSIGN', firstEmployee.id), { ...audit, eventId: randomUUID() }), (error) => hasApiCode(error, 'SCHEDULE_ASSIGNMENT_DUPLICATE'));
  await prisma.leaveRequest.create({ data: { organizationId: workspaceId, employeeId: secondEmployee.id,
    startsAt: new Date('2026-11-02T00:00:00Z'), endsAt: new Date('2026-11-03T00:00:00Z'), status: 'APPROVED', leaveType: 'ANNUAL' } });
  await assert.rejects(persistence.changeAssignments(workspaceId, scheduleId, revision.id,
    command(5, 'REPLACE', firstEmployee.id, secondEmployee.id), { ...audit, eventId: randomUUID() }), (error) => hasApiCode(error, 'EMPLOYEE_APPROVED_LEAVE'));
  await prisma.leaveRequest.deleteMany({ where: { organizationId: workspaceId, employeeId: secondEmployee.id } });

  const secondShift = await prisma.shiftInstance.create({ data: {
    organizationId: workspaceId, scheduleId, revisionId: revision.id, shiftTypeId: shiftType.id,
    startsAt: new Date('2026-11-02T20:00:00Z'), endsAt: new Date('2026-11-03T04:00:00Z'), requiredCount: 2, requiredSkillCode: 'ICU',
  } });
  await assert.rejects(persistence.changeAssignments(workspaceId, scheduleId, revision.id,
    { expectedVersion: 5, operation: 'ASSIGN', shiftId: secondShift.id, employeeId: firstEmployee.id }, { ...audit, eventId: randomUUID() }),
  (error) => hasApiCode(error, 'INSUFFICIENT_REST'));
  const overlapShift = await prisma.shiftInstance.create({ data: {
    organizationId: workspaceId, scheduleId, revisionId: revision.id, shiftTypeId: shiftType.id,
    startsAt: new Date('2026-11-02T15:00:00Z'), endsAt: new Date('2026-11-02T23:00:00Z'), requiredCount: 2, requiredSkillCode: 'ICU',
  } });
  await assert.rejects(persistence.changeAssignments(workspaceId, scheduleId, revision.id,
    { expectedVersion: 5, operation: 'ASSIGN', shiftId: overlapShift.id, employeeId: firstEmployee.id }, { ...audit, eventId: randomUUID() }),
  (error) => hasApiCode(error, 'EMPLOYEE_SHIFT_OVERLAP'));

  const capacityFilled = await persistence.changeAssignments(workspaceId, scheduleId, revision.id,
    command(5, 'ASSIGN', secondEmployee.id), { ...audit, eventId: randomUUID() });
  assert.equal(capacityFilled.version, 6);
  const thirdEmployee = await prisma.employee.create({ data: { organizationId: workspaceId, departmentId: department.id, fullName: 'Synthetic nurse three', profession: 'NURSE' } });
  await prisma.employeeSkill.create({ data: { organizationId: workspaceId, employeeId: thirdEmployee.id, code: 'ICU' } });
  await assert.rejects(persistence.changeAssignments(workspaceId, scheduleId, revision.id,
    command(6, 'ASSIGN', thirdEmployee.id), { ...audit, eventId: randomUUID() }),
  (error) => hasApiCode(error, 'SCHEDULE_ASSIGNMENT_CAPACITY_EXCEEDED'));

  const concurrentShift = await prisma.shiftInstance.create({ data: {
    organizationId: workspaceId, scheduleId, revisionId: revision.id, shiftTypeId: shiftType.id,
    startsAt: new Date('2026-11-04T08:00:00Z'), endsAt: new Date('2026-11-04T16:00:00Z'), requiredCount: 2, requiredSkillCode: 'ICU',
  } });
  const currentVersion = (await prisma.scheduleRevision.findUniqueOrThrow({ where: { id: revision.id } })).version;
  const concurrent = await Promise.allSettled([firstEmployee, secondEmployee].map((employee) => persistence.changeAssignments(workspaceId, scheduleId, revision.id,
    { expectedVersion: currentVersion, operation: 'ASSIGN', shiftId: concurrentShift.id, employeeId: employee.id }, { ...audit, eventId: randomUUID() })));
  assert.deepEqual(concurrent.map(({ status }) => status).sort(), ['fulfilled', 'rejected']);
  const concurrencyError = concurrent.find(({ status }) => status === 'rejected').reason;
  assert.ok(hasApiCode(concurrencyError, 'SCHEDULE_REVISION_VERSION_CONFLICT'));
  assert.equal(await prisma.assignment.count({ where: { organizationId: workspaceId, revisionId: revision.id, shiftId: concurrentShift.id } }), 1);

  const beforeRollback = await prisma.scheduleRevision.findUniqueOrThrow({ where: { id: revision.id } });
  const beforeRollbackCount = await prisma.assignment.count({ where: { organizationId: workspaceId, revisionId: revision.id } });
  const failingAudit = { async append() { throw new Error('Injected audit failure'); } };
  const rollbackPersistence = new PrismaScheduleRevisionPersistence(prisma, failingAudit);
  const rollbackEmployee = await prisma.employee.create({ data: { organizationId: workspaceId, departmentId: department.id, fullName: 'Synthetic rollback nurse', profession: 'NURSE' } });
  await prisma.employeeSkill.create({ data: { organizationId: workspaceId, employeeId: rollbackEmployee.id, code: 'ICU' } });
  await assert.rejects(rollbackPersistence.changeAssignments(workspaceId, scheduleId, revision.id,
    { expectedVersion: beforeRollback.version, operation: 'ASSIGN', shiftId: concurrentShift.id,
      employeeId: rollbackEmployee.id },
    { ...audit, eventId: randomUUID() }), /Injected audit failure/u);
  assert.equal((await prisma.scheduleRevision.findUniqueOrThrow({ where: { id: revision.id } })).version, beforeRollback.version);
  assert.equal(await prisma.assignment.count({ where: { organizationId: workspaceId, revisionId: revision.id } }), beforeRollbackCount);

  const revisionAuditFailure = new PrismaScheduleRevisionPersistence(prisma, {
    async append(transaction, record) {
      if (record.action === 'schedule.revision.created') throw new Error('Injected initial revision audit failure');
      return new PrismaAuditOutboxWriter().append(transaction, record);
    },
    async appendMany(transaction, records) { return new PrismaAuditOutboxWriter().appendMany(transaction, records); },
  });
  const failedScheduleName = `Rollback schedule ${randomUUID()}`;
  await assert.rejects(revisionAuditFailure.createSchedule(workspaceId, {
    departmentId: department.id, name: failedScheduleName, startDate: '2026-11-01', endDate: '2026-11-30',
  }, { actorId: owner.id, correlationId: randomUUID(), requestId: randomUUID(), eventId: randomUUID() }), /Injected initial revision audit failure/u);
  assert.equal(await prisma.schedule.count({ where: { organizationId: workspaceId, name: failedScheduleName } }), 0,
    'schedule and first revision roll back when revision audit/outbox append fails');

  const actions = await prisma.auditEvent.findMany({ where: { organizationId: workspaceId, aggregateType: 'ScheduleRevision', aggregateId: revision.id }, select: { action: true }, orderBy: { createdAt: 'asc' } });
  assert.deepEqual(actions.map(({ action }) => action), ['schedule.revision.created', 'schedule.assignment.assigned', 'schedule.assignment.assigned', 'schedule.assignment.removed', 'schedule.assignment.replaced', 'schedule.assignment.assigned', 'schedule.assignment.assigned']);
  assert.equal(await prisma.outboxEvent.count({ where: { organizationId: workspaceId, aggregateId: revision.id, eventType: { startsWith: 'schedule.assignment.' } } }), 6);
});

test('schedule assignment SWAP atomically exchanges two same-revision employees with one version and audit event', async () => {
  const ownerToken = await createOwner('assignment-swap-owner');
  const ownerEmail = [...testEmails].find((email) => email.startsWith('assignment-swap-owner-'));
  const owner = await prisma.user.findUniqueOrThrow({ where: { email: ownerEmail }, select: { id: true } });
  const workspaceId = await createWorkspace(ownerToken, 'Synthetic Swap Hospital');
  const department = await prisma.department.create({ data: { organizationId: workspaceId, name: `Swap ${randomUUID()}` } });
  const schedule = await request(`/workspaces/${workspaceId}/schedules`, 'POST', ownerToken, {
    departmentId: department.id, name: 'Swap roster', startDate: '2026-11-01', endDate: '2026-11-30',
  });
  assert.equal(schedule.status, 201);
  const revision = schedule.json.revisions[0];
  const shiftType = await prisma.shiftType.create({ data: { organizationId: workspaceId, code: `S${randomUUID().slice(0, 7).toUpperCase()}`, name: 'Swap shift', startMinute: 480, durationMinutes: 480 } });
  const firstShift = await prisma.shiftInstance.create({ data: { organizationId: workspaceId, scheduleId: schedule.json.id, revisionId: revision.id,
    shiftTypeId: shiftType.id, startsAt: new Date('2026-11-02T08:00:00Z'), endsAt: new Date('2026-11-02T16:00:00Z'), requiredCount: 1 } });
  const secondShift = await prisma.shiftInstance.create({ data: { organizationId: workspaceId, scheduleId: schedule.json.id, revisionId: revision.id,
    shiftTypeId: shiftType.id, startsAt: new Date('2026-11-03T08:00:00Z'), endsAt: new Date('2026-11-03T16:00:00Z'), requiredCount: 1 } });
  const firstEmployee = await prisma.employee.create({ data: { organizationId: workspaceId, departmentId: department.id, fullName: 'Synthetic swap nurse one', profession: 'NURSE' } });
  const secondEmployee = await prisma.employee.create({ data: { organizationId: workspaceId, departmentId: department.id, fullName: 'Synthetic swap nurse two', profession: 'NURSE' } });
  await prisma.assignment.createMany({ data: [
    { organizationId: workspaceId, revisionId: revision.id, shiftId: firstShift.id, employeeId: firstEmployee.id },
    { organizationId: workspaceId, revisionId: revision.id, shiftId: secondShift.id, employeeId: secondEmployee.id },
  ] });
  const result = await request(`/workspaces/${workspaceId}/schedules/${schedule.json.id}/revisions/${revision.id}/assignments`, 'PATCH', ownerToken, {
    expectedVersion: 1, operation: 'SWAP', shiftId: firstShift.id, employeeId: firstEmployee.id, replacementEmployeeId: secondEmployee.id,
    sourceAssignmentShiftId: secondShift.id,
  });
  assert.equal(result.status, 200);
  assert.equal(result.json.version, 2);
  assert.deepEqual(result.json.shifts.map(({ id, assignments }) => [id, assignments.map(({ employeeId }) => employeeId)]), [
    [firstShift.id, [secondEmployee.id]], [secondShift.id, [firstEmployee.id]],
  ]);
  assert.equal(await prisma.auditEvent.count({ where: { organizationId: workspaceId, action: 'schedule.assignment.swapped', aggregateId: revision.id } }), 1);
  assert.equal(await prisma.outboxEvent.count({ where: { organizationId: workspaceId, eventType: 'schedule.assignment.swapped', aggregateId: revision.id } }), 1);
  const unrelatedSource = await request(`/workspaces/${workspaceId}/schedules/${schedule.json.id}/revisions/${revision.id}/assignments`, 'PATCH', ownerToken, {
    expectedVersion: 2, operation: 'SWAP', shiftId: firstShift.id, employeeId: secondEmployee.id,
    replacementEmployeeId: firstEmployee.id, sourceAssignmentShiftId: randomUUID(),
  });
  assert.equal(unrelatedSource.status, 409);
  assert.equal(unrelatedSource.json.code, 'SCHEDULE_ASSIGNMENT_NOT_FOUND');
  assert.equal((await prisma.scheduleRevision.findUniqueOrThrow({ where: { id: revision.id } })).version, 2);
  const openShift = await prisma.shiftInstance.create({ data: { organizationId: workspaceId, scheduleId: schedule.json.id, revisionId: revision.id,
    shiftTypeId: shiftType.id, startsAt: new Date('2026-11-05T08:00:00Z'), endsAt: new Date('2026-11-05T16:00:00Z'), requiredCount: 1 } });
  const move = await request(`/workspaces/${workspaceId}/schedules/${schedule.json.id}/revisions/${revision.id}/assignments`, 'PATCH', ownerToken, {
    expectedVersion: 2, operation: 'MOVE', shiftId: openShift.id, employeeId: secondEmployee.id, sourceAssignmentShiftId: firstShift.id,
  });
  assert.equal(move.status, 200);
  assert.equal(move.json.version, 3);
  const afterMove = await prisma.scheduleRevision.findUniqueOrThrow({ where: { id: revision.id }, include: { shifts: { include: { assignments: true }, orderBy: { startsAt: 'asc' } } } });
  assert.deepEqual(afterMove.shifts.map((shift) => [shift.id, shift.assignments.map(({ employeeId }) => employeeId)]), [
    [firstShift.id, []], [secondShift.id, [firstEmployee.id]], [openShift.id, [secondEmployee.id]],
  ]);
  assert.equal(await prisma.auditEvent.count({ where: { organizationId: workspaceId, action: 'schedule.assignment.moved', aggregateId: revision.id } }), 1);
  assert.equal(await prisma.outboxEvent.count({ where: { organizationId: workspaceId, eventType: 'schedule.assignment.moved', aggregateId: revision.id } }), 1);
});

test('assignment edits materialize only current verified solver output and keep external warnings locked', async () => {
  const ownerToken = await createOwner('assignment-solver-owner');
  const ownerEmail = [...testEmails].find((email) => email.startsWith('assignment-solver-owner-'));
  const owner = await prisma.user.findUniqueOrThrow({ where: { email: ownerEmail }, select: { id: true } });
  const workspaceId = await createWorkspace(ownerToken, 'Synthetic Solver Assignment Hospital');
  const department = await prisma.department.create({ data: { organizationId: workspaceId, name: `Solver assignment ${randomUUID()}` } });
  const employeeOne = await prisma.employee.create({ data: { organizationId: workspaceId, departmentId: department.id, fullName: 'Solver nurse one', profession: 'NURSE' } });
  const employeeTwo = await prisma.employee.create({ data: { organizationId: workspaceId, departmentId: department.id, fullName: 'Solver nurse two', profession: 'NURSE' } });
  await prisma.employeeSkill.createMany({ data: [employeeOne, employeeTwo].map(({ id }) => ({ organizationId: workspaceId, employeeId: id, code: 'ICU' })) });
  const shiftType = await prisma.shiftType.create({ data: { organizationId: workspaceId, code: `S${randomUUID().slice(0, 7).toUpperCase()}`, name: 'Solver shift', startMinute: 480, durationMinutes: 480 } });
  const rules = { minimumRestMinutes: 0, maximumWorkMinutesPerRolling7Days: 10080, maximumConsecutiveShiftDays: 14,
    fairnessWeights: { weekend: 0, night: 0, holiday: 0, preference: 0 }, requiredQualifications: [] };
  const ruleSet = await prisma.ruleSet.create({ data: { organizationId: workspaceId, currentVersion: 1 } });
  const rulesetVersion = await prisma.ruleSetVersion.create({ data: {
    organizationId: workspaceId, ruleSetId: ruleSet.id, version: 1, schemaVersion: 2,
    checksum: checksumRuleSetSnapshot(rules, 2), snapshot: rules, createdBy: owner.id,
  } });
  const createSchedule = async (name) => {
    const response = await request(`/workspaces/${workspaceId}/schedules`, 'POST', ownerToken, {
      departmentId: department.id, name, startDate: '2026-11-01', endDate: '2026-11-30',
    });
    assert.equal(response.status, 201);
    const revision = response.json.revisions[0];
    await prisma.scheduleRevision.update({ where: { id: revision.id }, data: { rulesetVersionId: rulesetVersion.id, status: 'READY', version: 3 } });
    const shift = await prisma.shiftInstance.create({ data: {
      organizationId: workspaceId, scheduleId: response.json.id, revisionId: revision.id, shiftTypeId: shiftType.id,
      startsAt: new Date('2026-11-05T08:00:00Z'), endsAt: new Date('2026-11-05T16:00:00Z'), requiredCount: 2, requiredSkillCode: 'ICU',
    } });
    return { scheduleId: response.json.id, revisionId: revision.id, shiftId: shift.id };
  };
  const makeResult = (jobId, target, assignmentRows, warning = false) => ({
    schemaVersion: '1.0', jobId, tenantId: workspaceId, scheduleId: target.scheduleId, revisionId: target.revisionId,
    snapshotHash: target.snapshotHash, rulesetVersionId: rulesetVersion.id, status: 'FEASIBLE',
    assignments: assignmentRows,
    independentValidation: {
      valid: true, validatorVersion: '1', crossUnitTemporaryStaffing: warning ? 'UNVERIFIED' : 'NOT_PRESENT',
      violations: [], warnings: warning ? ['CROSS_UNIT_TEMPORARY_STAFFING_UNVERIFIED'] : [],
    },
  });
  const createJob = async (target, assignmentRows, warning = false) => {
    const jobId = randomUUID();
    const snapshotHash = `sha256:${'a'.repeat(64)}`;
    const resultTarget = { ...target, snapshotHash };
    await prisma.generationJob.create({ data: {
      jobId, organizationId: workspaceId, scheduleId: target.scheduleId, revisionId: target.revisionId,
      createdBy: owner.id, sourceRevisionVersion: 1, snapshotHash, idempotencyKey: randomUUID(), status: 'COMPLETED', progress: 100,
      result: makeResult(jobId, resultTarget, assignmentRows, warning),
    } });
    return jobId;
  };

  const generatedTarget = await createSchedule('Verified solver roster');
  await createJob(generatedTarget, [{ shiftId: generatedTarget.shiftId, employeeId: employeeOne.id }]);
  const persistence = new PrismaScheduleRevisionPersistence(prisma, new PrismaAuditOutboxWriter());
  const audit = { actorId: owner.id, correlationId: randomUUID(), requestId: randomUUID(), eventId: randomUUID() };
  const edited = await persistence.changeAssignments(workspaceId, generatedTarget.scheduleId, generatedTarget.revisionId, {
    expectedVersion: 3, operation: 'ASSIGN', shiftId: generatedTarget.shiftId, employeeId: employeeTwo.id,
  }, audit);
  assert.deepEqual(edited.shifts[0].assignments.map(({ employeeId, source }) => ({ employeeId, source })), [
    { employeeId: employeeOne.id, source: 'GENERATED' }, { employeeId: employeeTwo.id, source: 'MANUAL' },
  ]);
  assert.equal(edited.status, 'DRAFT');
  assert.equal(edited.version, 4);

  const staleTarget = await createSchedule('Stale solver roster');
  await prisma.assignment.create({ data: { organizationId: workspaceId, revisionId: staleTarget.revisionId,
    shiftId: staleTarget.shiftId, employeeId: employeeTwo.id, source: 'GENERATED' } });
  const staleJobId = await createJob(staleTarget, [{ shiftId: staleTarget.shiftId, employeeId: employeeOne.id }]);
  const staleJob = await prisma.generationJob.findUniqueOrThrow({ where: { jobId: staleJobId } });
  await prisma.generationJob.update({ where: { jobId: staleJobId }, data: { result: { ...staleJob.result, snapshotHash: `sha256:${'b'.repeat(64)}` } } });
  const staleFallback = await persistence.changeAssignments(workspaceId, staleTarget.scheduleId, staleTarget.revisionId, {
    expectedVersion: 3, operation: 'ASSIGN', shiftId: staleTarget.shiftId, employeeId: employeeOne.id,
  }, { ...audit, eventId: randomUUID() });
  assert.deepEqual(staleFallback.shifts[0].assignments.map(({ employeeId }) => employeeId).sort(), [employeeOne.id, employeeTwo.id].sort());

  const solverForkTarget = await createSchedule('Verified solver published roster');
  await createJob(solverForkTarget, [{ shiftId: solverForkTarget.shiftId, employeeId: employeeOne.id }]);
  await prisma.scheduleRevision.update({ where: { id: solverForkTarget.revisionId }, data: { status: 'PUBLISHED', version: 4, publishedAt: new Date() } });
  await prisma.schedule.update({ where: { id_organizationId: { id: solverForkTarget.scheduleId, organizationId: workspaceId } }, data: { status: 'PUBLISHED', currentPublishedRevisionId: solverForkTarget.revisionId } });
  const solverFork = await persistence.forkPublishedRevision(workspaceId, solverForkTarget.scheduleId, solverForkTarget.revisionId, 4, { ...audit, eventId: randomUUID() });
  assert.equal(solverFork.status, 'DRAFT');
  assert.equal(solverFork.parentRevisionId, solverForkTarget.revisionId);
  assert.equal(solverFork.shifts[0].assignments.length, 1);
  assert.equal(solverFork.shifts[0].assignments[0].employeeId, employeeOne.id);
  assert.equal(solverFork.shifts[0].assignments[0].source, 'GENERATED');
  assert.equal((await prisma.scheduleRevision.findUniqueOrThrow({ where: { id: solverForkTarget.revisionId }, include: { shifts: { include: { assignments: true } } } })).shifts[0].assignments.length, 0);

  const warningTarget = await createSchedule('Warning solver roster');
  await createJob(warningTarget, [{ shiftId: warningTarget.shiftId, employeeId: employeeOne.id }], true);
  const revisionsBeforeRejectedFork = await prisma.scheduleRevision.count({ where: { scheduleId: warningTarget.scheduleId } });
  await assert.rejects(persistence.changeAssignments(workspaceId, warningTarget.scheduleId, warningTarget.revisionId, {
    expectedVersion: 3, operation: 'ASSIGN', shiftId: warningTarget.shiftId, employeeId: employeeTwo.id,
  }, { ...audit, eventId: randomUUID() }), (error) => hasApiCode(error, 'SCHEDULE_UNVERIFIED_EXTERNAL_EDIT_LOCKED'));

  await prisma.scheduleRevision.update({ where: { id: warningTarget.revisionId }, data: { status: 'PUBLISHED', version: 4, publishedAt: new Date() } });
  await prisma.schedule.update({ where: { id_organizationId: { id: warningTarget.scheduleId, organizationId: workspaceId } }, data: { status: 'PUBLISHED', currentPublishedRevisionId: warningTarget.revisionId } });
  await assert.rejects(persistence.changeAssignments(workspaceId, warningTarget.scheduleId, warningTarget.revisionId, {
    expectedVersion: 4, operation: 'REMOVE', shiftId: warningTarget.shiftId, employeeId: employeeOne.id,
  }, { ...audit, eventId: randomUUID() }), (error) => hasApiCode(error, 'SCHEDULE_REVISION_IMMUTABLE'));
  await assert.rejects(persistence.forkPublishedRevision(workspaceId, warningTarget.scheduleId, warningTarget.revisionId, 4, { ...audit, eventId: randomUUID() }),
    (error) => hasApiCode(error, 'SCHEDULE_UNVERIFIED_EXTERNAL_EDIT_LOCKED'));
  assert.equal(await prisma.scheduleRevision.count({ where: { scheduleId: warningTarget.scheduleId } }), revisionsBeforeRejectedFork);
  assert.equal((await prisma.scheduleRevision.findUniqueOrThrow({ where: { id: warningTarget.revisionId } })).version, 4);
});
