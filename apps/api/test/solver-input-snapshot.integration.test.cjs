const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { Test } = require('@nestjs/testing');
const { randomUUID } = require('node:crypto');
const { resolve } = require('node:path');
const { PrismaClient } = require('@prisma/client');
const { AppModule } = require('../dist/app.module');
const { IDENTITY_EMAIL_SENDER } = require('../dist/modules/identity/application/identity-email-sender.port');
const { configureApi } = require('../dist/shared/http/configure-api');
const { checksumRuleSetSnapshot } = require('../dist/modules/policies/domain/rule-set-policy');
const { AUDIT_OUTBOX_WRITER } = require('../dist/modules/audit/application/audit-outbox.port');
const { PrismaAuditOutboxWriter } = require('../dist/modules/audit/infrastructure/prisma-audit-outbox-writer');
const { Queue } = require('bullmq');
const { redisConnection } = require('../dist/modules/optimization/infrastructure/bullmq-generation-queue');
const { GENERATION_QUEUE_NAME } = require('../dist/modules/optimization/application/generation-queue.port');
const { OUTBOX_PUBLISHER } = require('../dist/modules/audit/application/outbox-publisher.port');
const { GenerationWorker } = require('../dist/modules/optimization/infrastructure/generation.worker');
const { AuthRateLimitGuard } = require('../dist/shared/security/auth-rate-limit.guard');
const { hashRateLimitSubject } = require('../dist/modules/identity/domain/auth-rate-limit');

const prisma = new PrismaClient();
const generatedEmails = [];
const testEmails = new Set();
const testQueueIds = new Set();
let testIpSubjectHashes = [];
let failSnapshotAudit = false;
let app;
let base;
let queue;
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
  process.env.GENERATION_WORKER_ENABLED = 'false';
  process.env.REDIS_URL ??= 'redis://localhost:56379';
  process.env.AUTH_RATE_LIMIT_SECRET = `${randomUUID()}${randomUUID()}`;
  testIpSubjectHashes = ['127.0.0.1', '::ffff:127.0.0.1', '::1', 'unknown'].map((ip) => hashRateLimitSubject(`ip:${ip}`));
  await prisma.authRateLimitBucket.deleteMany({ where: { subjectHash: { in: testIpSubjectHashes } } });
  const testingModule = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(IDENTITY_EMAIL_SENDER).useValue(emailSender)
    .overrideGuard(AuthRateLimitGuard).useValue({ canActivate: () => true })
    .overrideProvider(AUDIT_OUTBOX_WRITER).useValue({
      async append(tx, record) {
        if (failSnapshotAudit && record.action === 'schedule.solver.snapshot.created') throw new Error('Synthetic audit failure');
        return new PrismaAuditOutboxWriter().append(tx, record);
      },
      async appendMany(tx, records) { return new PrismaAuditOutboxWriter().appendMany(tx, records); },
    })
    .compile();
  app = testingModule.createNestApplication();
  queue = new Queue(GENERATION_QUEUE_NAME, { connection: redisConnection() });
  app.setGlobalPrefix('v1');
  configureApi(app);
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${app.getHttpServer().address().port}/v1`;
});

after(async () => {
  if (app) await app.close();
  if (queue) {
    for (const id of testQueueIds) {
      const queued = await queue.getJob(id);
      if (queued && await queued.getState() !== 'active') await queued.remove().catch(() => undefined);
    }
    await queue.close();
  }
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
    await prisma.department.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.organization.deleteMany({ where: { id: { in: workspaceIds } } });
    await prisma.session.deleteMany({ where: { userId: { in: userIds } } });
  }
  if (userIds.length) await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  if (testIpSubjectHashes.length) await prisma.authRateLimitBucket.deleteMany({ where: { subjectHash: { in: testIpSubjectHashes } } });
  await prisma.$disconnect();
});

test('generation stores an encrypted tenant snapshot that stays immutable after source edits', async () => {
  const { email, token } = await createOwner();
  const workspace = (await request('/workspaces', 'POST', token, { hospitalName: 'Synthetic Snapshot Hospital', unitName: 'Emergency' })).json;
  const scheduler = await createOwner();
  const schedulerUser = await prisma.user.findUniqueOrThrow({ where: { email: scheduler.email }, select: { id: true } });
  await prisma.workspaceMembership.create({ data: { organizationId: workspace.id, userId: schedulerUser.id, role: 'SCHEDULER' } });
  const user = await prisma.user.findUniqueOrThrow({ where: { email }, select: { id: true } });
  const membership = await prisma.workspaceMembership.findFirstOrThrow({ where: { organizationId: workspace.id, userId: user.id }, select: { organization: { select: { id: true } } } });
  const department = await prisma.department.findFirstOrThrow({ where: { organizationId: workspace.id, name: 'Emergency' }, select: { id: true } });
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
  const idempotencyKey = randomUUID();
  const rolledBack = await request(`/workspaces/${workspace.id}/schedules/${scheduleId}/revisions/${revisionId}/solver-snapshots`, 'POST', token, { expectedVersion: 1, idempotencyKey });
  failSnapshotAudit = false;
  assert.equal(rolledBack.status, 500);
  assert.equal(await prisma.solverInputSnapshot.count({ where: { organizationId: workspace.id } }), 0);
  assert.equal(await prisma.generationJob.count({ where: { organizationId: workspace.id } }), 0);
  assert.equal(await prisma.outboxEvent.count({ where: { organizationId: workspace.id, eventType: 'generation.job.queued' } }), 0);
  const draftAfterRollback = await prisma.scheduleRevision.findUniqueOrThrow({ where: { id: revisionId } });
  assert.equal(draftAfterRollback.status, 'DRAFT');
  assert.equal(draftAfterRollback.version, 1);

  const revisionsPage = await request(`/workspaces/${workspace.id}/schedules/${scheduleId}/revisions?page=1&pageSize=1`, 'GET', token);
  assert.equal(revisionsPage.status, 200);
  assert.equal(revisionsPage.json.items.length, 1);
  assert.equal(revisionsPage.json.items[0].id, revisionId);
  assert.deepEqual(revisionsPage.json.pagination, { page: 1, pageSize: 1, totalItems: 1, totalPages: 1 });
  assert.equal((await request(`/workspaces/${workspace.id}/schedules/${scheduleId}/revisions?pageSize=101`, 'GET', token)).status, 400);
  assert.equal((await request(`/workspaces/${workspace.id}/schedules/${scheduleId}/generate`, 'POST', token,
    { revisionId, expectedVersion: 1, idempotencyKey, unexpected: true })).status, 400);
  const created = await request(`/workspaces/${workspace.id}/schedules/${scheduleId}/generate`, 'POST', scheduler.token,
    { revisionId, expectedVersion: 1, idempotencyKey });
  assert.equal(created.status, 201, JSON.stringify(created.json));
  assert.equal(created.json.status, 'QUEUED');
  const replayed = await request(`/workspaces/${workspace.id}/schedules/${scheduleId}/generate`, 'POST', token,
    { revisionId, expectedVersion: 1, idempotencyKey });
  assert.equal(replayed.status, 201);
  assert.equal(replayed.json.jobId, created.json.jobId);
  testQueueIds.add(created.json.jobId);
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
  assert.equal(await prisma.outboxEvent.count({ where: { organizationId: workspace.id, eventType: 'generation.job.queued', aggregateId: revisionId } }), 1);
  const queueEvent = { eventId: randomUUID(), organizationId: workspace.id, aggregateType: 'GenerationJob', aggregateId: created.json.jobId,
    eventType: 'generation.job.queued', correlationId: 'synthetic-correlation', requestId: 'synthetic-request', attempts: 0,
    payload: { jobId: created.json.jobId, deliveryId: created.json.jobId, tenantId: workspace.id, scheduleId, revisionId,
      snapshotHash: created.json.snapshotHash, rulesetVersionId: rulesetVersion.id } };
  const relayed = await app.get('OUTBOX_PROCESSOR').runBatch(100, 'generation.job.%');
  assert.ok(relayed.claimed >= 1);
  assert.ok(relayed.delivered >= 1);
  assert.equal((await prisma.outboxEvent.findFirstOrThrow({ where: { organizationId: workspace.id, aggregateId: revisionId, eventType: 'generation.job.queued' } })).status, 'DELIVERED');
  await app.get(OUTBOX_PUBLISHER).publish(queueEvent);
  await app.get(OUTBOX_PUBLISHER).publish(queueEvent);
  const bullJob = await queue.getJob(created.json.jobId);
  assert.ok(bullJob);
  const persistedCorrelationId = (await prisma.generationJob.findUniqueOrThrow({ where: { jobId: created.json.jobId } })).correlationId;
  assert.deepEqual(bullJob.data, { ...queueEvent.payload, requestId: persistedCorrelationId, correlationId: persistedCorrelationId });
  assert.equal(JSON.stringify(bullJob.data).includes('Synthetic Person Do Not Persist'), false);
  const jobPath = `/workspaces/${workspace.id}/schedules/${scheduleId}/revisions/${revisionId}/generation-jobs/${created.json.jobId}`;
  const status = await request(jobPath, 'GET', token);
  assert.equal(status.status, 200);
  assert.deepEqual({ status: status.json.status, attempts: status.json.attempts, progress: status.json.progress, snapshotHash: status.json.snapshotHash },
    { status: 'QUEUED', attempts: 0, progress: 0, snapshotHash: created.json.snapshotHash });
  const immutableRead = JSON.stringify(read.json);

  await prisma.employeeSkill.updateMany({ where: { employeeId: employee.id }, data: { code: 'UPDATED_AFTER_SNAPSHOT' } });
  const secondRead = await request(`/internal/solver-snapshots/${created.json.jobId}/read`, 'POST', undefined, { snapshotHash: created.json.snapshotHash }, { Authorization: `Bearer ${workerToken}` });
  assert.equal(secondRead.status, 201);
  assert.equal(JSON.stringify(secondRead.json), immutableRead);

  const wrongHash = await request(`/internal/solver-snapshots/${created.json.jobId}/read`, 'POST', undefined, { snapshotHash: `sha256:${'0'.repeat(64)}` }, { Authorization: `Bearer ${workerToken}` });
  assert.equal(wrongHash.status, 404);
  const wrongToken = await request(`/internal/solver-snapshots/${created.json.jobId}/read`, 'POST', undefined, { snapshotHash: created.json.snapshotHash }, { Authorization: 'Bearer invalid' });
  assert.equal(wrongToken.status, 401);
  const otherWorkspace = await request(`/workspaces/${randomUUID()}/schedules/${scheduleId}/revisions/${revisionId}/solver-snapshots`, 'POST', token, { expectedVersion: 1, idempotencyKey: randomUUID() });
  assert.equal(otherWorkspace.status, 403);
  const foreign = await createOwner();
  const foreignWorkspace = await request('/workspaces', 'POST', foreign.token, { hospitalName: 'Synthetic Other Hospital', unitName: 'Emergency' });
  assert.equal(foreignWorkspace.status, 201);
  const foreignRead = await request(`/workspaces/${foreignWorkspace.json.id}/generation-jobs/${created.json.jobId}`, 'GET', foreign.token);
  assert.equal(foreignRead.status, 404);
  const workspaceScopedJob = await request(`/workspaces/${workspace.id}/generation-jobs/${created.json.jobId}`, 'GET', token);
  assert.equal(workspaceScopedJob.status, 200);
  assert.equal(workspaceScopedJob.json.jobId, created.json.jobId);
  assert.equal(await prisma.solverInputSnapshot.count({ where: { organizationId: workspace.id } }), 1);
  const viewer = await createOwner();
  const viewerUser = await prisma.user.findUniqueOrThrow({ where: { email: viewer.email }, select: { id: true } });
  await prisma.workspaceMembership.create({ data: { organizationId: workspace.id, userId: viewerUser.id, role: 'VIEWER' } });
  const viewerDenied = await request(`/workspaces/${workspace.id}/generation-jobs/${created.json.jobId}/cancel`, 'POST', viewer.token);
  assert.equal(viewerDenied.status, 403);

  await prisma.generationJob.update({ where: { jobId: created.json.jobId }, data: { status: 'FAILED', attempts: 1, errorCode: 'SOLVER_PROCESS_FAILED' } });
  const retried = await request(`${jobPath}/retry`, 'POST', token);
  assert.equal(retried.status, 201, JSON.stringify(retried.json));
  assert.equal(retried.json.status, 'QUEUED');
  const cancelled = await request(`/workspaces/${workspace.id}/generation-jobs/${created.json.jobId}/cancel`, 'POST', token);
  assert.equal(cancelled.status, 201, JSON.stringify(cancelled.json));
  assert.equal(cancelled.json.status, 'CANCELLED');
  assert.equal((await prisma.scheduleRevision.findUniqueOrThrow({ where: { id: revisionId } })).status, 'DRAFT', 'cancelling must release the revision for a new generation attempt');
  const retryCancelled = await request(`${jobPath}/retry`, 'POST', token);
  assert.equal(retryCancelled.status, 409);

  const workerDates = nextWeekdayDates(3);
  const workerSchedule = await request(`/workspaces/${workspace.id}/schedules`, 'POST', token, {
    departmentId: department.id, name: 'Synthetic worker schedule', startDate: workerDates.start, endDate: workerDates.end,
  });
  assert.equal(workerSchedule.status, 201);
  const workerRevision = workerSchedule.json.revisions[0];
  const workerCorrelationId = randomUUID();
  await prisma.scheduleRevision.update({ where: { id: workerRevision.id }, data: { rulesetVersionId: rulesetVersion.id } });
  const duplicateKeyAcrossRevision = await request(`/workspaces/${workspace.id}/schedules/${workerSchedule.json.id}/revisions/${workerRevision.id}/solver-snapshots`, 'POST', token, {
    expectedVersion: 1, idempotencyKey,
  });
  assert.equal(duplicateKeyAcrossRevision.status, 409);
  const workerCreated = await request(`/workspaces/${workspace.id}/schedules/${workerSchedule.json.id}/revisions/${workerRevision.id}/solver-snapshots`, 'POST', token, {
    expectedVersion: 1, idempotencyKey: randomUUID(),
  }, { 'x-correlation-id': workerCorrelationId });
  assert.equal(workerCreated.status, 201, JSON.stringify(workerCreated.json));
  testQueueIds.add(workerCreated.json.jobId);
  const workerPayload = { jobId: workerCreated.json.jobId, deliveryId: workerCreated.json.jobId, tenantId: workspace.id,
    scheduleId: workerSchedule.json.id, revisionId: workerRevision.id, snapshotHash: workerCreated.json.snapshotHash };
  await app.get(OUTBOX_PUBLISHER).publish({ ...queueEvent, eventId: randomUUID(), aggregateId: workerCreated.json.jobId, payload: workerPayload });
  process.env.GENERATION_WORKER_ENABLED = 'true';
  const generationWorker = app.get(GenerationWorker);
  generationWorker.onModuleInit();
  let workerStatus = 'QUEUED';
  const workerStatusPath = `/workspaces/${workspace.id}/schedules/${workerSchedule.json.id}/revisions/${workerRevision.id}/generation-jobs/${workerCreated.json.jobId}`;
  for (let i = 0; i < 100 && workerStatus === 'QUEUED'; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    workerStatus = (await request(workerStatusPath, 'GET', token)).json.status;
  }
  for (let i = 0; i < 100 && workerStatus === 'RUNNING'; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    workerStatus = (await request(workerStatusPath, 'GET', token)).json.status;
  }
  const completedWorkerJob = await request(workerStatusPath, 'GET', token);
  assert.equal(workerStatus, 'COMPLETED', JSON.stringify(completedWorkerJob.json));
  assert.equal(completedWorkerJob.json.correlationId, workerCorrelationId);
  assert.equal((await prisma.generationJob.findUniqueOrThrow({ where: { jobId: workerCreated.json.jobId } })).correlationId, workerCorrelationId);
  assert.ok(['OPTIMAL', 'FEASIBLE'].includes(completedWorkerJob.json.result.status));
  assert.equal(completedWorkerJob.json.result.independentValidation.valid, true);
  const fairnessReport = completedWorkerJob.json.result.fairnessReport;
  assert.ok(Array.isArray(fairnessReport) && fairnessReport.length > 0);
  assert.deepEqual(new Set(fairnessReport.map(({ component }) => component)), new Set(['TOTAL_WORK_MINUTES', 'HISTORICAL_WORKLOAD_MINUTES', 'NIGHT_MINUTES', 'WEEKEND_MINUTES', 'HOLIDAY_MINUTES', 'PREFERENCE']));
  assert.equal(completedWorkerJob.json.progress, 100);
  const workerRevisionAfterValidation = await prisma.scheduleRevision.findUniqueOrThrow({ where: { id: workerRevision.id } });
  assert.equal(workerRevisionAfterValidation.status, 'GENERATING', 'solver completion alone must not mark a revision ready');
  const validJobResult = (await prisma.generationJob.findUniqueOrThrow({ where: { jobId: workerCreated.json.jobId } })).result;
  await prisma.generationJob.update({ where: { jobId: workerCreated.json.jobId }, data: { result: { ...validJobResult, independentValidation: null } } });
  const readyWithoutValidation = await request(`/workspaces/${workspace.id}/schedules/${workerSchedule.json.id}/revisions/${workerRevision.id}/transitions`, 'POST', token,
    { expectedVersion: workerRevisionAfterValidation.version, status: 'READY' });
  assert.equal(readyWithoutValidation.status, 409);
  assert.match(readyWithoutValidation.json.code, /SCHEDULE_SOLVER_RESULT_NOT_VALIDATED/u);
  const publishWithoutValidation = await request(`/workspaces/${workspace.id}/schedules/${workerSchedule.json.id}/revisions/${workerRevision.id}/publish`, 'POST', token,
    { expectedVersion: workerRevisionAfterValidation.version, idempotencyKey: randomUUID() });
  assert.equal(publishWithoutValidation.status, 409);
  await prisma.generationJob.update({ where: { jobId: workerCreated.json.jobId }, data: { result: validJobResult } });
  const readyWithValidation = await request(`/workspaces/${workspace.id}/schedules/${workerSchedule.json.id}/revisions/${workerRevision.id}/transitions`, 'POST', token,
    { expectedVersion: workerRevisionAfterValidation.version, status: 'READY' });
  assert.equal(readyWithValidation.status, 201, JSON.stringify(readyWithValidation.json));

  const sleeperScript = resolve(__dirname, 'fixtures/solver-sleeper.py');
  process.env.SOLVER_SCRIPT_PATH = sleeperScript;
  process.env.GENERATION_JOB_MAX_ATTEMPTS = '1';
  process.env.GENERATION_JOB_TIMEOUT_SECONDS = '1';
  const timeoutSchedule = await request(`/workspaces/${workspace.id}/schedules`, 'POST', token, {
    departmentId: department.id, name: 'Synthetic solver timeout', startDate: workerDates.start, endDate: workerDates.end,
  });
  assert.equal(timeoutSchedule.status, 201);
  const timeoutRevision = timeoutSchedule.json.revisions[0];
  await prisma.scheduleRevision.update({ where: { id: timeoutRevision.id }, data: { rulesetVersionId: rulesetVersion.id } });
  const timeoutCreated = await request(`/workspaces/${workspace.id}/schedules/${timeoutSchedule.json.id}/revisions/${timeoutRevision.id}/solver-snapshots`, 'POST', token, {
    expectedVersion: 1, idempotencyKey: randomUUID(),
  });
  assert.equal(timeoutCreated.status, 201, JSON.stringify(timeoutCreated.json));
  testQueueIds.add(timeoutCreated.json.jobId);
  const timeoutJobPath = `/workspaces/${workspace.id}/schedules/${timeoutSchedule.json.id}/revisions/${timeoutRevision.id}/generation-jobs/${timeoutCreated.json.jobId}`;
  const timeoutRow = await prisma.generationJob.findUniqueOrThrow({ where: { jobId: timeoutCreated.json.jobId } });
  await app.get(OUTBOX_PUBLISHER).publish({ ...queueEvent, eventId: randomUUID(), aggregateId: timeoutCreated.json.jobId,
    payload: { jobId: timeoutCreated.json.jobId, deliveryId: timeoutCreated.json.jobId, tenantId: workspace.id,
      scheduleId: timeoutSchedule.json.id, revisionId: timeoutRevision.id, snapshotHash: timeoutCreated.json.snapshotHash,
      correlationId: timeoutRow.correlationId } });
  let timeoutStatus = 'QUEUED';
  for (let i = 0; i < 60 && !['FAILED', 'COMPLETED'].includes(timeoutStatus); i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    timeoutStatus = (await request(timeoutJobPath, 'GET', token)).json.status;
  }
  const timeoutJob = await request(timeoutJobPath, 'GET', token);
  assert.equal(timeoutJob.json.status, 'FAILED', JSON.stringify(timeoutJob.json));
  assert.equal(timeoutJob.json.errorCode, 'SOLVER_TIMEOUT');
  assert.equal(generationWorker.activeChildren.size, 0, 'timeout must terminate the solver child process');

  process.env.GENERATION_JOB_TIMEOUT_SECONDS = '30';
  const cancelSchedule = await request(`/workspaces/${workspace.id}/schedules`, 'POST', token, {
    departmentId: department.id, name: 'Synthetic solver cancellation', startDate: workerDates.start, endDate: workerDates.end,
  });
  assert.equal(cancelSchedule.status, 201);
  const cancelRevision = cancelSchedule.json.revisions[0];
  await prisma.scheduleRevision.update({ where: { id: cancelRevision.id }, data: { rulesetVersionId: rulesetVersion.id } });
  const cancelCreated = await request(`/workspaces/${workspace.id}/schedules/${cancelSchedule.json.id}/revisions/${cancelRevision.id}/solver-snapshots`, 'POST', token, {
    expectedVersion: 1, idempotencyKey: randomUUID(),
  });
  assert.equal(cancelCreated.status, 201);
  testQueueIds.add(cancelCreated.json.jobId);
  const cancelRow = await prisma.generationJob.findUniqueOrThrow({ where: { jobId: cancelCreated.json.jobId } });
  await app.get(OUTBOX_PUBLISHER).publish({ ...queueEvent, eventId: randomUUID(), aggregateId: cancelCreated.json.jobId,
    payload: { jobId: cancelCreated.json.jobId, deliveryId: cancelCreated.json.jobId, tenantId: workspace.id,
      scheduleId: cancelSchedule.json.id, revisionId: cancelRevision.id, snapshotHash: cancelCreated.json.snapshotHash,
      correlationId: cancelRow.correlationId } });
  const cancelJobPath = `/workspaces/${workspace.id}/schedules/${cancelSchedule.json.id}/revisions/${cancelRevision.id}/generation-jobs/${cancelCreated.json.jobId}`;
  let cancelStatus = 'QUEUED';
  for (let i = 0; i < 50 && cancelStatus !== 'RUNNING'; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    cancelStatus = (await request(cancelJobPath, 'GET', token)).json.status;
  }
  assert.equal(cancelStatus, 'RUNNING');
  assert.equal((await request(`${cancelJobPath}/cancel`, 'POST', token)).json.status, 'CANCELLED');
  for (let i = 0; i < 40 && generationWorker.activeChildren.size > 0; i += 1) await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(generationWorker.activeChildren.size, 0, 'cancellation must terminate the solver child process');
  process.env.SOLVER_SCRIPT_PATH = 'apps/solver/solver.py';
  delete process.env.GENERATION_JOB_MAX_ATTEMPTS;
  process.env.GENERATION_JOB_TIMEOUT_SECONDS = '300';

  const staleSchedule = await request(`/workspaces/${workspace.id}/schedules`, 'POST', token, {
    departmentId: department.id, name: 'Synthetic stale worker schedule', startDate: workerDates.start, endDate: workerDates.end,
  });
  assert.equal(staleSchedule.status, 201);
  const staleRevision = staleSchedule.json.revisions[0];
  await prisma.scheduleRevision.update({ where: { id: staleRevision.id }, data: { rulesetVersionId: rulesetVersion.id } });
  const staleWorkerJob = await request(`/workspaces/${workspace.id}/schedules/${staleSchedule.json.id}/revisions/${staleRevision.id}/solver-snapshots`, 'POST', token, {
    expectedVersion: 1, idempotencyKey: randomUUID(),
  });
  assert.equal(staleWorkerJob.status, 201, JSON.stringify(staleWorkerJob.json));
  testQueueIds.add(staleWorkerJob.json.jobId);
  const newerRevisionVersion = 3;
  await prisma.scheduleRevision.update({ where: { id: staleRevision.id }, data: { status: 'DRAFT', version: newerRevisionVersion } });
  await prisma.schedule.update({ where: { id: staleSchedule.json.id }, data: { status: 'DRAFT', version: { increment: 1 } } });
  const staleWorkerPayload = { jobId: staleWorkerJob.json.jobId, deliveryId: staleWorkerJob.json.jobId, tenantId: workspace.id,
    scheduleId: staleSchedule.json.id, revisionId: staleRevision.id, snapshotHash: staleWorkerJob.json.snapshotHash };
  await app.get(OUTBOX_PUBLISHER).publish({ ...queueEvent, eventId: randomUUID(), aggregateId: staleWorkerJob.json.jobId, payload: staleWorkerPayload });
  const staleWorkerPath = `/workspaces/${workspace.id}/schedules/${staleSchedule.json.id}/revisions/${staleRevision.id}/generation-jobs/${staleWorkerJob.json.jobId}`;
  let staleWorkerStatus = 'QUEUED';
  for (let i = 0; i < 100 && staleWorkerStatus === 'QUEUED'; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    staleWorkerStatus = (await request(staleWorkerPath, 'GET', token)).json.status;
  }
  assert.equal(staleWorkerStatus, 'FAILED');
  assert.equal((await request(staleWorkerPath, 'GET', token)).json.errorCode, 'STALE_REVISION');
  const unchangedNewerRevision = await prisma.scheduleRevision.findUniqueOrThrow({ where: { id: staleRevision.id } });
  assert.equal(unchangedNewerRevision.status, 'DRAFT');
  assert.equal(unchangedNewerRevision.version, newerRevisionVersion);
  await generationWorker.onModuleDestroy();
  process.env.GENERATION_WORKER_ENABLED = 'false';

  await assert.rejects(
    prisma.solverInputSnapshot.update({ where: { jobId: created.json.jobId }, data: { expiresAt: new Date(Date.now() - 60_000) } }),
    /SOLVER_INPUT_SNAPSHOT_IMMUTABLE/u,
  );
  const snapshotStore = app.get('SOLVER_SNAPSHOT_STORE');
  assert.equal(await snapshotStore.deleteExpired(new Date(Date.now() + 3 * 24 * 60 * 60 * 1000)), 5);
  assert.equal(await prisma.generationJob.count({ where: { organizationId: workspace.id } }), 5, 'job history must outlive encrypted snapshot retention');
  const expiredRead = await request(`/internal/solver-snapshots/${created.json.jobId}/read`, 'POST', undefined, { snapshotHash: created.json.snapshotHash }, { Authorization: `Bearer ${workerToken}` });
  assert.equal(expiredRead.status, 404);
});

test('stale revision version and published revision cannot create snapshots', async () => {
  const { email, token } = await createOwner();
  const workspace = (await request('/workspaces', 'POST', token, { hospitalName: 'Synthetic Stale Hospital', unitName: 'Emergency' })).json;
  const user = await prisma.user.findUniqueOrThrow({ where: { email }, select: { id: true } });
  const department = await prisma.department.findFirstOrThrow({ where: { organizationId: workspace.id, name: 'Emergency' }, select: { id: true } });
  const schedule = await prisma.schedule.create({ data: { organizationId: workspace.id, departmentId: department.id, name: 'Stale test', startDate: new Date('2026-11-02T00:00:00.000Z'), endDate: new Date('2026-11-02T00:00:00.000Z'), revisions: { create: { revisionNumber: 1, status: 'DRAFT', version: 2, startDate: new Date('2026-11-02T00:00:00.000Z'), endDate: new Date('2026-11-02T00:00:00.000Z') } } }, include: { revisions: true } });
  const stale = await request(`/workspaces/${workspace.id}/schedules/${schedule.id}/revisions/${schedule.revisions[0].id}/solver-snapshots`, 'POST', token, { expectedVersion: 1, idempotencyKey: randomUUID() });
  assert.equal(stale.status, 409);
  await prisma.scheduleRevision.update({ where: { id: schedule.revisions[0].id }, data: { status: 'PUBLISHED', publishedAt: new Date() } });
  const published = await request(`/workspaces/${workspace.id}/schedules/${schedule.id}/revisions/${schedule.revisions[0].id}/solver-snapshots`, 'POST', token, { expectedVersion: 2, idempotencyKey: randomUUID() });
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
