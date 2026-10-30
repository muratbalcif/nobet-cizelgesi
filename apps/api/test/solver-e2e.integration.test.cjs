const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createHash, randomUUID } = require('node:crypto');
const { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { dirname, resolve } = require('node:path');
const { execFileSync } = require('node:child_process');
const { Test } = require('@nestjs/testing');
const { PrismaClient } = require('@prisma/client');
const { Queue } = require('bullmq');
const { AppModule } = require('../dist/app.module');
const { IDENTITY_EMAIL_SENDER } = require('../dist/modules/identity/application/identity-email-sender.port');
const { configureApi } = require('../dist/shared/http/configure-api');
const { checksumRuleSetSnapshot } = require('../dist/modules/policies/domain/rule-set-policy');
const { GENERATION_QUEUE_NAME } = require('../dist/modules/optimization/application/generation-queue.port');
const { redisConnection } = require('../dist/modules/optimization/infrastructure/bullmq-generation-queue');
const { GenerationWorker } = require('../dist/modules/optimization/infrastructure/generation.worker');
const { AuthRateLimitGuard } = require('../dist/shared/security/auth-rate-limit.guard');
const { hashRateLimitSubject } = require('../dist/modules/identity/domain/auth-rate-limit');
const ExcelJS = require('exceljs');
const pilotProfiles = require('./fixtures/healthcare-pilot-profiles.json').profiles;

const prisma = new PrismaClient();
const generatedEmails = [];
const testEmails = new Set();
const queueIds = new Set();
const observations = [];
const policy = {
  minimumRestMinutes: 660,
  maximumWorkMinutesPerRolling7Days: 2880,
  maximumConsecutiveShiftDays: 6,
  fairnessWeights: { weekend: 60, night: 40, holiday: 20, preference: 10 },
  requiredQualifications: [{ profession: 'NURSE', skillCode: 'RN' }],
};
const emailSender = {
  async sendVerificationEmail(email, token) { generatedEmails.push({ email, token }); },
  async sendPasswordResetEmail() {},
};

let app;
let queue;
let base;
let worker;
let processor;
let resourceLog;
let wrapperPath;
let retryMarker;
let testIpHashes = [];

async function request(path, method = 'GET', token, body) {
  const response = await fetch(base + path, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });
  return { status: response.status, json: await response.json() };
}

async function requestBytes(path, token) {
  const response = await fetch(base + path, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    signal: AbortSignal.timeout(10_000),
  });
  return { status: response.status, headers: response.headers, bytes: Buffer.from(await response.arrayBuffer()) };
}

async function createOwner(label) {
  const email = `${label}-${randomUUID()}@example.test`;
  testEmails.add(email);
  const password = 'synthetic-test-password-never-used-in-production!';
  const registration = await request('/auth/register', 'POST', undefined, { email, password });
  assert.equal(registration.status, 202, JSON.stringify(registration.json));
  const verification = generatedEmails.findLast((message) => message.email === email);
  assert.ok(verification);
  assert.equal((await request('/auth/verify-email', 'POST', undefined, { token: verification.token })).status, 200);
  const login = await request('/auth/login', 'POST', undefined, { email, password });
  assert.equal(login.status, 200);
  return { email, token: login.json.accessToken };
}

async function createTenant(label, employeeCount, options = {}) {
  const owner = await createOwner(`${label}-owner`);
  const created = await request('/workspaces', 'POST', owner.token, {
    hospitalName: options.hospitalName ?? `Synthetic ${label} Hospital`,
    unitName: options.unitName ?? 'Synthetic Unit',
  });
  assert.equal(created.status, 201);
  const workspaceId = created.json.id;
  const user = await prisma.user.findUniqueOrThrow({ where: { email: owner.email }, select: { id: true } });
  const department = await prisma.department.create({ data: { organizationId: workspaceId, name: `Synthetic ${label} Department` } });
  const employees = await prisma.employee.createMany({ data: Array.from({ length: employeeCount }, (_, index) => ({
    organizationId: workspaceId,
    departmentId: department.id,
    fullName: `Synthetic ${label} Staff ${String(index + 1).padStart(3, '0')}`,
    profession: 'NURSE',
    fte: options.fteValues?.[index] ?? 1,
  })) });
  assert.equal(employees.count, employeeCount);
  const employeeRows = await prisma.employee.findMany({ where: { organizationId: workspaceId, departmentId: department.id }, orderBy: { fullName: 'asc' } });
  await prisma.employeeSkill.createMany({ data: employeeRows.filter((_, index) => !(label === 'twenty' && index === 0)).map((employee) => ({
    organizationId: workspaceId, employeeId: employee.id, code: 'RN',
  })) });
  const shiftTypes = await Promise.all([
    ['MORNING', 0, 'DAY'], ['AFTERNOON', 480, 'DAY'], ['NIGHT', 960, 'NIGHT'],
  ].map(([code, startMinute, period]) => prisma.shiftType.create({ data: {
    organizationId: workspaceId, code: `${label.toUpperCase()}_${code}`, name: `Synthetic ${code}`, startMinute, durationMinutes: 480, period,
  } })));
  await prisma.shiftNeedRule.createMany({ data: shiftTypes.flatMap((shiftType) => ['WEEKDAY', 'WEEKEND'].map((dayType) => ({
    organizationId: workspaceId, shiftTypeId: shiftType.id, dayType, requiredCount: 1, profession: 'NURSE', requiredSkillCode: 'RN',
  }))) });
  const ruleSet = await prisma.ruleSet.create({ data: { organizationId: workspaceId, currentVersion: 1 } });
  const ruleVersion = await prisma.ruleSetVersion.create({ data: {
    organizationId: workspaceId, ruleSetId: ruleSet.id, version: 1, schemaVersion: 2,
    checksum: checksumRuleSetSnapshot(options.policy ?? policy, 2), snapshot: options.policy ?? policy, createdBy: user.id,
  } });
  return { ...owner, workspaceId, departmentId: department.id, employeeIds: employeeRows.map(({ id }) => id), employeeNames: employeeRows.map(({ fullName }) => fullName), shiftTypes, ruleVersionId: ruleVersion.id };
}

async function createScheduleAndShifts(tenant, { days, employeeCount, label, startOffsetDays = 45, shiftsPerDay = 3 }) {
  const start = new Date();
  start.setUTCHours(0, 0, 0, 0);
  start.setUTCDate(start.getUTCDate() + startOffsetDays);
  const end = new Date(start);
  end.setUTCDate(end.getUTCDate() + days - 1);
  const startDate = start.toISOString().slice(0, 10);
  const endDate = end.toISOString().slice(0, 10);
  const created = await request(`/workspaces/${tenant.workspaceId}/schedules`, 'POST', tenant.token, {
    departmentId: tenant.departmentId, name: `Synthetic ${label} ${randomUUID().slice(0, 8)}`, startDate, endDate,
  });
  assert.equal(created.status, 201, JSON.stringify(created.json));
  const revision = created.json.revisions[0];
  await prisma.scheduleRevision.update({ where: { id: revision.id }, data: { rulesetVersionId: tenant.ruleVersionId } });
  const rows = [];
  for (let day = 0; day < days; day += 1) {
    const current = new Date(start);
    current.setUTCDate(current.getUTCDate() + day);
    for (let shiftIndex = 0; shiftIndex < shiftsPerDay; shiftIndex += 1) {
      const shiftType = tenant.shiftTypes[shiftIndex];
      const startsAt = new Date(current);
      startsAt.setUTCHours(shiftIndex * 8, 0, 0, 0);
      const endsAt = new Date(startsAt.getTime() + 8 * 60 * 60_000);
      rows.push({ organizationId: tenant.workspaceId, scheduleId: created.json.id, revisionId: revision.id,
        shiftTypeId: shiftType.id, startsAt, endsAt, requiredCount: 1, requiredSkillCode: 'RN' });
    }
  }
  await prisma.shiftInstance.createMany({ data: rows });
  if (label === 'twenty-30d') {
    const firstShift = rows[0];
    await prisma.leaveRequest.create({ data: {
      organizationId: tenant.workspaceId, employeeId: tenant.employeeIds[1], startsAt: firstShift.startsAt,
      endsAt: firstShift.endsAt, status: 'APPROVED', leaveType: 'ANNUAL',
    } });
  }
  const persistedShifts = await prisma.shiftInstance.findMany({ where: { organizationId: tenant.workspaceId, revisionId: revision.id }, orderBy: { startsAt: 'asc' } });
  return { scheduleId: created.json.id, revisionId: revision.id, expectedVersion: revision.version, shifts: persistedShifts, employeeCount };
}

async function startJob(tenant, schedule) {
  const generated = await request(`/workspaces/${tenant.workspaceId}/schedules/${schedule.scheduleId}/generate`, 'POST', tenant.token, {
    revisionId: schedule.revisionId, expectedVersion: schedule.expectedVersion, idempotencyKey: randomUUID(),
  });
  assert.equal(generated.status, 201, JSON.stringify(generated.json));
  queueIds.add(generated.json.jobId);
  return { ...schedule, tenantId: tenant.workspaceId, token: tenant.token, jobId: generated.json.jobId, snapshotHash: generated.json.snapshotHash };
}

async function publishGenerationOutbox() {
  await processor.runBatch(100, 'generation.job.%');
}

async function waitForTerminal(job) {
  const deadline = Date.now() + 180_000;
  let last;
  while (Date.now() < deadline) {
    await publishGenerationOutbox();
    const response = await request(`/workspaces/${job.tenantId}/generation-jobs/${job.jobId}`, 'GET', job.token);
    assert.equal(response.status, 200, JSON.stringify(response.json));
    last = response.json;
    if (['COMPLETED', 'FAILED', 'CANCELLED'].includes(last.status)) return last;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.fail(`Generation ${job.jobId} timed out; latest=${JSON.stringify(last && { status: last.status, attempts: last.attempts })}`);
}

async function measureJob(job, result) {
  const row = await prisma.generationJob.findUniqueOrThrow({ where: { jobId: job.jobId } });
  const deliveryIds = Array.from({ length: Math.max(0, row.attempts) }, (_, index) => `${job.jobId}-retry-${index + 1}`).reverse().concat(job.jobId);
  let bullJob;
  for (const deliveryId of deliveryIds) {
    bullJob = await queue.getJob(deliveryId);
    if (bullJob?.processedOn && bullJob.timestamp) break;
  }
  const measurement = {
    staff: job.employeeCount,
    days: job.shifts.length / 3,
    shifts: job.shifts.length,
    outcome: result.result?.status ?? result.errorCode,
    bullQueueDelayMs: bullJob?.processedOn && bullJob.timestamp ? bullJob.processedOn - bullJob.timestamp : null,
    generationQueueLatencyMs: row.startedAt ? row.startedAt.getTime() - row.createdAt.getTime() : null,
    solverRuntimeMs: Number(result.result?.runtimeMs ?? 0),
    endToEndMs: row.completedAt ? row.completedAt.getTime() - row.createdAt.getTime() : null,
  };
  observations.push(measurement);
  return measurement;
}

function percentile95(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.ceil(sorted.length * 0.95) - 1];
}

before(async () => {
  const database = new URL(process.env.DATABASE_URL);
  assert.ok(['localhost', '127.0.0.1', '::1'].includes(database.hostname), 'E2E requires loopback PostgreSQL with synthetic fixtures');
  process.env.REDIS_URL ??= 'redis://localhost:56379';
  process.env.AUTH_RATE_LIMIT_SECRET = `${randomUUID()}${randomUUID()}`;
  process.env.SOLVER_SNAPSHOT_ENCRYPTION_KEY = Buffer.alloc(32, 71).toString('base64');
  process.env.SOLVER_SNAPSHOT_ENCRYPTION_KEY_ID = 'f2-11-test-v1';
  process.env.SOLVER_SNAPSHOT_RETENTION_DAYS = '2';
  process.env.GENERATION_WORKER_ENABLED = 'false';
  process.env.GENERATION_WORKER_CONCURRENCY = '2';
  process.env.GENERATION_JOB_MAX_ATTEMPTS = '3';
  process.env.GENERATION_JOB_TIMEOUT_SECONDS = '300';
  testIpHashes = ['127.0.0.1', '::ffff:127.0.0.1', '::1', 'unknown'].map((ip) => hashRateLimitSubject(`ip:${ip}`));
  await prisma.authRateLimitBucket.deleteMany({ where: { subjectHash: { in: testIpHashes } } });

  const root = resolve(__dirname, '../../..');
  const localPython = resolve(root, 'apps/solver/.venv/bin/python');
  const configuredPython = process.env.SOLVER_PYTHON_BIN;
  const actualPython = configuredPython || (existsSync(localPython) ? localPython : execFileSync('which', ['python3'], { encoding: 'utf8' }).trim());
  const temp = resolve('/tmp', `nobet-f2-11-${randomUUID()}`);
  mkdirSync(temp, { recursive: true });
  resourceLog = resolve(temp, 'solver-resource-usage.jsonl');
  retryMarker = resolve(temp, 'fail-once.marker');
  wrapperPath = resolve(temp, 'python-resource-wrapper.sh');
  const wrapperPython = resolve(temp, 'resource_wrapper.py');
  writeFileSync(wrapperPython, `import json, os, resource, subprocess, sys\n\nchild = subprocess.run([${JSON.stringify(actualPython)}, *sys.argv[1:]], stdin=sys.stdin.buffer, stdout=sys.stdout.buffer, stderr=sys.stderr.buffer)\nusage = resource.getrusage(resource.RUSAGE_CHILDREN)\nrss = usage.ru_maxrss / (1024 * 1024 if sys.platform == "darwin" else 1024)\nwith open(${JSON.stringify(resourceLog)}, "a", encoding="utf-8") as report:\n    report.write(json.dumps({"cpuSeconds": usage.ru_utime + usage.ru_stime, "peakRssMb": rss}) + "\\n")\nsys.exit(child.returncode)\n`);
  writeFileSync(wrapperPath, `#!/bin/sh\nexec /usr/bin/env python3 ${JSON.stringify(wrapperPython)} "$@"\n`);
  chmodSync(wrapperPath, 0o700);
  process.env.SOLVER_PYTHON_BIN = wrapperPath;

  const testingModule = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(IDENTITY_EMAIL_SENDER).useValue(emailSender)
    .overrideGuard(AuthRateLimitGuard).useValue({ canActivate: () => true })
    .compile();
  app = testingModule.createNestApplication();
  queue = new Queue(GENERATION_QUEUE_NAME, { connection: redisConnection() });
  app.setGlobalPrefix('v1');
  configureApi(app);
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${app.getHttpServer().address().port}/v1`;
  worker = app.get(GenerationWorker);
  process.env.GENERATION_WORKER_ENABLED = 'true';
  worker.onModuleInit();
  processor = app.get('OUTBOX_PROCESSOR');
});

after(async () => {
  if (app) await app.close();
  if (queue) {
    for (const jobId of queueIds) {
      const queued = await queue.getJob(jobId);
      if (queued && await queued.getState() !== 'active') await queued.remove().catch(() => undefined);
      for (const suffix of [1, 2, 3]) {
        const retried = await queue.getJob(`${jobId}-retry-${suffix}`);
        if (retried && await retried.getState() !== 'active') await retried.remove().catch(() => undefined);
      }
    }
    await queue.close();
  }
  const users = testEmails.size ? await prisma.user.findMany({ where: { email: { in: [...testEmails] } }, select: { id: true } }) : [];
  const userIds = users.map(({ id }) => id);
  const workspaceIds = userIds.length ? [...new Set((await prisma.workspaceMembership.findMany({ where: { userId: { in: userIds } }, select: { organizationId: true } })).map(({ organizationId }) => organizationId))] : [];
  if (workspaceIds.length) {
    await prisma.solverInputSnapshot.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.generationJob.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.assignment.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.shiftInstance.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.scheduleRevision.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.schedule.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.shiftNeedRule.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.shiftType.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.employeeSkill.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.leaveRequest.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.employee.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.department.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.ruleSetVersion.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.ruleSet.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.auditEvent.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.outboxEvent.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.workspaceMembership.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.department.deleteMany({ where: { organizationId: { in: workspaceIds } } });
    await prisma.organization.deleteMany({ where: { id: { in: workspaceIds } } });
  }
  if (userIds.length) {
    await prisma.session.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  }
  if (testIpHashes.length) await prisma.authRateLimitBucket.deleteMany({ where: { subjectHash: { in: testIpHashes } } });
  await prisma.$disconnect();
  if (wrapperPath) rmSync(dirname(wrapperPath), { recursive: true, force: true });
  process.env.GENERATION_WORKER_ENABLED = 'false';
  process.env.SOLVER_SCRIPT_PATH = 'apps/solver/solver.py';
});

test('PostgreSQL + Redis + Python worker: synthetic load, hard rules, tenant isolation, retry and performance report', { timeout: 900_000 }, async () => {
  const twenty = await createTenant('twenty', 20);
  const fifty = await createTenant('fifty', 50);

  const firstTwenty = await createScheduleAndShifts(twenty, { days: 30, employeeCount: 20, label: 'twenty-30d' });
  const firstFifty = await createScheduleAndShifts(fifty, { days: 31, employeeCount: 50, label: 'fifty-31d' });
  assert.equal(firstTwenty.shifts.length, 90);
  assert.equal(firstFifty.shifts.length, 93);
  const simultaneous = await Promise.all([startJob(twenty, firstTwenty), startJob(fifty, firstFifty)]);
  assert.equal((await request(`/workspaces/${fifty.workspaceId}/generation-jobs/${simultaneous[0].jobId}`, 'GET', fifty.token)).status, 404,
    'a different tenant must not discover another workspace job');
  const parallelResults = await Promise.all(simultaneous.map(waitForTerminal));
  assert.ok(parallelResults.every(({ status }) => status === 'COMPLETED'));
  for (let index = 0; index < simultaneous.length; index += 1) {
    const job = simultaneous[index];
    const result = parallelResults[index];
    assert.ok(['OPTIMAL', 'FEASIBLE'].includes(result.result.status), JSON.stringify(result.result));
    assert.equal(result.result.independentValidation.valid, true);
    assert.equal(result.result.tenantId, job.tenantId);
    assert.equal(result.result.snapshotHash, job.snapshotHash);
    assert.equal(result.result.assignments.length, job.shifts.length);
    assert.equal(JSON.stringify(result.result).includes((job === simultaneous[0] ? twenty : fifty).employeeNames[0]), false);
    const snapshot = await prisma.solverInputSnapshot.findUniqueOrThrow({ where: { jobId: job.jobId } });
    assert.equal(snapshot.organizationId, job.tenantId);
    assert.equal(snapshot.ciphertext.includes((job === simultaneous[0] ? twenty : fifty).employeeNames[0]), false);
    const metric = await measureJob(job, result);
    assert.ok(metric.bullQueueDelayMs >= 0);
    assert.ok(metric.generationQueueLatencyMs >= metric.bullQueueDelayMs);
    assert.ok(metric.endToEndMs >= metric.solverRuntimeMs);
    const outputShiftById = new Map(job.shifts.map((shift) => [shift.id, shift]));
    assert.ok(result.result.assignments.some(({ shiftId }) => {
      const sourceShift = outputShiftById.get(shiftId);
      return sourceShift && sourceShift.shiftTypeId === (job === simultaneous[0] ? twenty : fifty).shiftTypes[2].id;
    }), 'night shifts must be staffed');
    if (job === simultaneous[0]) {
      assert.equal(result.result.assignments.some(({ employeeId }) => employeeId === twenty.employeeIds[0]), false, 'employee lacking RN skill must not be assigned');
      assert.equal(result.result.assignments.some(({ employeeId, shiftId }) => employeeId === twenty.employeeIds[1]
        && outputShiftById.get(shiftId).startsAt.getTime() === job.shifts[0].startsAt.getTime()), false, 'approved leave must block the overlapping shift');
    }
  }

  const scaleRuns = [...simultaneous];
  const extraRuns = await Promise.all([
    ...Array.from({ length: 2 }, async (_, index) => {
      const schedule = await createScheduleAndShifts(twenty, { days: 30, employeeCount: 20, startOffsetDays: 120 + index * 60, label: `twenty-repeat-${index}` });
      return startJob(twenty, schedule);
    }),
    ...Array.from({ length: 2 }, async (_, index) => {
      const schedule = await createScheduleAndShifts(fifty, { days: 31, employeeCount: 50, startOffsetDays: 120 + index * 60, label: `fifty-repeat-${index}` });
      return startJob(fifty, schedule);
    }),
  ]);
  await Promise.all(extraRuns.map(async (job) => {
    const result = await waitForTerminal(job);
    assert.equal(result.status, 'COMPLETED', JSON.stringify(result));
    assert.ok(['OPTIMAL', 'FEASIBLE'].includes(result.result.status));
    assert.equal(result.result.independentValidation.valid, true);
    await measureJob(job, result);
  }));
  scaleRuns.push(...extraRuns);

  const capacityDepartment = await prisma.department.create({ data: { organizationId: twenty.workspaceId, name: 'Synthetic Capacity Department' } });
  const capacityEmployee = await prisma.employee.create({ data: { organizationId: twenty.workspaceId, departmentId: capacityDepartment.id,
    fullName: 'Synthetic Capacity Staff', profession: 'NURSE', skills: { create: [{ code: 'RN' }] } } });
  const capacityDate = new Date();
  capacityDate.setUTCHours(0, 0, 0, 0);
  capacityDate.setUTCDate(capacityDate.getUTCDate() + 100);
  const capacityDateText = capacityDate.toISOString().slice(0, 10);
  const capacityScheduleResponse = await request(`/workspaces/${twenty.workspaceId}/schedules`, 'POST', twenty.token, {
    departmentId: capacityDepartment.id, name: 'Synthetic impossible capacity', startDate: capacityDateText, endDate: capacityDateText,
  });
  assert.equal(capacityScheduleResponse.status, 201);
  const capacityRevision = capacityScheduleResponse.json.revisions[0];
  await prisma.scheduleRevision.update({ where: { id: capacityRevision.id }, data: { rulesetVersionId: twenty.ruleVersionId } });
  const repeatedShiftStart = new Date(`${capacityDateText}T08:00:00.000Z`);
  const impossibleShifts = await Promise.all([0, 1].map(() => prisma.shiftInstance.create({ data: {
    organizationId: twenty.workspaceId, scheduleId: capacityScheduleResponse.json.id, revisionId: capacityRevision.id,
    shiftTypeId: twenty.shiftTypes[0].id, startsAt: repeatedShiftStart, endsAt: new Date(repeatedShiftStart.getTime() + 8 * 60 * 60_000),
    requiredCount: 1, requiredSkillCode: 'RN',
  } })));
  const impossibleJob = await startJob(twenty, { scheduleId: capacityScheduleResponse.json.id, revisionId: capacityRevision.id,
    expectedVersion: capacityRevision.version, shifts: impossibleShifts, employeeCount: 1 });
  const impossibleResult = await waitForTerminal(impossibleJob);
  assert.equal(impossibleResult.status, 'COMPLETED');
  assert.equal(impossibleResult.result.status, 'INFEASIBLE');
  assert.equal(impossibleResult.result.assignments.length, 0);
  await measureJob(impossibleJob, impossibleResult);

  const retrySchedule = await createScheduleAndShifts(twenty, { days: 1, employeeCount: 20, shiftsPerDay: 1, startOffsetDays: 300, label: 'retry' });
  const retryJob = await startJob(twenty, retrySchedule);
  rmSync(retryMarker, { force: true });
  const retryScript = resolve(dirname(wrapperPath), 'fail-once.py');
  const realSolver = resolve(__dirname, '../../solver/solver.py');
  writeFileSync(retryScript, `import os, sys\nfrom pathlib import Path\nmarker = Path(${JSON.stringify(retryMarker)})\nif not marker.exists():\n    marker.write_text("failed-once", encoding="utf-8")\n    sys.stderr.write("SYNTHETIC_TRANSIENT_FAILURE\\n")\n    raise SystemExit(2)\nos.execv(sys.executable, [sys.executable, "-u", ${JSON.stringify(realSolver)}])\n`);
  process.env.SOLVER_SCRIPT_PATH = retryScript;
  let retryResult;
  const retryDeadline = Date.now() + 120_000;
  while (Date.now() < retryDeadline) {
    await publishGenerationOutbox();
    const response = await request(`/workspaces/${retryJob.tenantId}/generation-jobs/${retryJob.jobId}`, 'GET', retryJob.token);
    retryResult = response.json;
    if (retryResult.status === 'COMPLETED' || retryResult.status === 'FAILED') break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  process.env.SOLVER_SCRIPT_PATH = 'apps/solver/solver.py';
  assert.equal(retryResult.status, 'COMPLETED', JSON.stringify(retryResult));
  assert.equal(retryResult.attempts, 2, 'transient engine failure must retry once before completion');
  assert.equal(retryResult.result.independentValidation.valid, true);
  const retryMetric = await measureJob(retryJob, retryResult);
  assert.equal(retryMetric.outcome, retryResult.result.status);

  const resources = readFileSync(resourceLog, 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line));
  assert.ok(resources.length >= observations.length, `expected one resource sample per solver launch; got ${resources.length}`);
  const scaleMetrics = observations.filter(({ shifts }) => shifts >= 90);
  const fiftyPersonMetrics = observations.filter(({ staff, shifts }) => staff === 50 && shifts === 93);
  const report = {
    generatedAt: new Date().toISOString(),
    syntheticOnly: true,
    runtime: { node: process.version, platform: process.platform, arch: process.arch },
    scenario: { staff: 50, days: 31, shiftsPerDay: 3, shiftsPerSchedule: 93, repetitions: fiftyPersonMetrics.length, concurrentTenants: 2 },
    completedScaleRuns: scaleRuns.length,
    p95: {
      fiftyPersonSolverRuntimeMs: percentile95(fiftyPersonMetrics.map(({ solverRuntimeMs }) => solverRuntimeMs)),
      fiftyPersonBullQueueDelayMs: percentile95(fiftyPersonMetrics.map(({ bullQueueDelayMs }) => bullQueueDelayMs)),
      fiftyPersonGenerationQueueLatencyMs: percentile95(fiftyPersonMetrics.map(({ generationQueueLatencyMs }) => generationQueueLatencyMs)),
      fiftyPersonEndToEndMs: percentile95(fiftyPersonMetrics.map(({ endToEndMs }) => endToEndMs)),
      mixedScaleSolverRuntimeMs: percentile95(scaleMetrics.map(({ solverRuntimeMs }) => solverRuntimeMs)),
      mixedScaleBullQueueDelayMs: percentile95(scaleMetrics.map(({ bullQueueDelayMs }) => bullQueueDelayMs)),
    },
    solverProcessResources: {
      launches: resources.length,
      totalCpuSeconds: Number(resources.reduce((sum, value) => sum + value.cpuSeconds, 0).toFixed(3)),
      peakRssMb: Number(Math.max(...resources.map((value) => value.peakRssMb)).toFixed(2)),
    },
    measurements: observations,
  };
  console.log(`F2-11_PERFORMANCE_REPORT ${JSON.stringify(report)}`);
  if (process.env.F2_E2E_PERFORMANCE_REPORT_PATH) {
    const reportPath = resolve(process.cwd(), process.env.F2_E2E_PERFORMANCE_REPORT_PATH);
    mkdirSync(dirname(reportPath), { recursive: true });
    writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`);
  }
});

async function runPilotScheduleLifecycle(profile) {
  const tenant = await createTenant(`f406-${profile.id}`, profile.staffCount, profile);
  const foreign = await createTenant(`x-${profile.id}`, 1, {
    hospitalName: profile.hospitalName,
    unitName: `Sentetik başka tenant ${profile.id}`,
  });
  assert.equal((await request(`/workspaces/${foreign.workspaceId}/employees`, 'GET', foreign.token)).status, 200);
  assert.equal((await request(`/workspaces/${tenant.workspaceId}/employees`, 'GET', foreign.token)).status, 403);
  assert.equal((await prisma.organization.findUniqueOrThrow({ where: { id: tenant.workspaceId } })).hospitalName,
    (await prisma.organization.findUniqueOrThrow({ where: { id: foreign.workspaceId } })).hospitalName);
  const start = new Date();
  start.setUTCHours(0, 0, 0, 0);
  start.setUTCDate(start.getUTCDate() + 75);
  const next = new Date(start);
  next.setUTCDate(next.getUTCDate() + 1);
  const startDate = start.toISOString().slice(0, 10);
  const endDate = next.toISOString().slice(0, 10);
  const created = await request(`/workspaces/${tenant.workspaceId}/schedules`, 'POST', tenant.token, {
    departmentId: tenant.departmentId, name: `Synthetic F4-06 ${profile.id} overnight lifecycle`, startDate, endDate,
  });
  assert.equal(created.status, 201, JSON.stringify(created.json));
  const scheduleId = created.json.id;
  const original = created.json.revisions[0];
  await prisma.scheduleRevision.update({ where: { id: original.id }, data: { rulesetVersionId: tenant.ruleVersionId } });

  const overnightStart = new Date(`${startDate}T20:00:00.000Z`);
  const overnightEnd = new Date(overnightStart.getTime() + 8 * 60 * 60_000);
  const shift = await prisma.shiftInstance.create({ data: {
    organizationId: tenant.workspaceId, scheduleId, revisionId: original.id,
    shiftTypeId: tenant.shiftTypes[2].id, startsAt: overnightStart, endsAt: overnightEnd,
    requiredCount: 1, requiredSkillCode: 'RN',
  } });
  const external = await prisma.externalPerson.create({ data: { organizationId: tenant.workspaceId, displayName: `Synthetic temporary cover ${profile.id}` } });
  const actor = await prisma.user.findUniqueOrThrow({ where: { email: tenant.email }, select: { id: true } });
  await prisma.temporaryStaffingRequest.create({ data: {
    organizationId: tenant.workspaceId, externalPersonId: external.id, sourceUnitLabel: 'Synthetic source unit',
    startsAt: new Date(`${endDate}T12:00:00.000Z`), endsAt: new Date(`${endDate}T20:00:00.000Z`),
    reason: 'EMERGENCY_COVER', requestedBy: actor.id, status: 'UNVERIFIED_EXTERNAL',
  } });
  await prisma.leaveRequest.create({ data: {
    organizationId: tenant.workspaceId, employeeId: tenant.employeeIds[0], startsAt: overnightStart,
    endsAt: overnightEnd, status: 'APPROVED', leaveType: 'ANNUAL',
  } });
  await prisma.availability.create({ data: {
    organizationId: tenant.workspaceId, employeeId: tenant.employeeIds[1], kind: 'UNAVAILABLE',
    startsAt: overnightStart, endsAt: overnightEnd,
  } });

  const job = await startJob(tenant, {
    scheduleId, revisionId: original.id, expectedVersion: original.version, shifts: [shift], employeeCount: tenant.employeeIds.length,
  });
  const completed = await waitForTerminal(job);
  assert.equal(completed.status, 'COMPLETED', JSON.stringify(completed));
  assert.ok(['OPTIMAL', 'FEASIBLE'].includes(completed.result.status), JSON.stringify(completed.result));
  assert.equal(completed.result.independentValidation.valid, true);
  assert.deepEqual(completed.result.assignments.map(({ shiftId }) => shiftId), [shift.id]);

  const generatedReady = await request(`/workspaces/${tenant.workspaceId}/schedules/${scheduleId}/revisions/${original.id}/transitions`, 'POST', tenant.token, {
    expectedVersion: original.version + 1, status: 'READY',
  });
  assert.equal(generatedReady.status, 201, JSON.stringify(generatedReady.json));
  assert.equal(generatedReady.json.status, 'READY');
  const originalAssignment = completed.result.assignments[0].employeeId;
  const alternatives = tenant.employeeIds.slice(2).filter((id) => id !== originalAssignment);
  assert.equal(alternatives.length, 2);
  const editPath = `/workspaces/${tenant.workspaceId}/schedules/${scheduleId}/revisions/${original.id}/assignments`;
  const simultaneousEdits = await Promise.all(alternatives.map((replacementEmployeeId) => request(editPath, 'PATCH', tenant.token, {
    expectedVersion: generatedReady.json.version, operation: 'REPLACE', shiftId: shift.id,
    employeeId: originalAssignment, replacementEmployeeId,
  })));
  assert.deepEqual(simultaneousEdits.map(({ status }) => status).sort(), [200, 409], JSON.stringify(simultaneousEdits.map(({ status, json }) => ({ status, json }))));
  const draftAfterEdit = await prisma.scheduleRevision.findUniqueOrThrow({ where: { id: original.id }, include: { shifts: { include: { assignments: true } } } });
  assert.equal(draftAfterEdit.status, 'DRAFT');
  assert.equal(draftAfterEdit.version, generatedReady.json.version + 1);
  assert.equal(draftAfterEdit.shifts[0].assignments.length, 1);
  const manuallyAssigned = draftAfterEdit.shifts[0].assignments[0].employeeId;
  assert.notEqual(manuallyAssigned, originalAssignment);

  const validatedReady = await request(`/workspaces/${tenant.workspaceId}/schedules/${scheduleId}/revisions/${original.id}/transitions`, 'POST', tenant.token, {
    expectedVersion: draftAfterEdit.version, status: 'READY',
  });
  assert.equal(validatedReady.status, 201, JSON.stringify(validatedReady.json));
  assert.equal(validatedReady.json.status, 'READY');
  const publishPath = `/workspaces/${tenant.workspaceId}/schedules/${scheduleId}/revisions/${original.id}/publish`;
  const scheduler = await createOwner(`f406-sched-${profile.id}`);
  const schedulerRow = await prisma.user.findUniqueOrThrow({ where: { email: scheduler.email }, select: { id: true } });
  await prisma.workspaceMembership.create({ data: { userId: schedulerRow.id, organizationId: tenant.workspaceId, role: 'SCHEDULER' } });
  assert.equal((await request(publishPath, 'POST', scheduler.token, {
    expectedVersion: validatedReady.json.version, idempotencyKey: randomUUID(),
  })).status, 403, 'scheduler can prepare a schedule but cannot publish');
  const stalePublish = await request(publishPath, 'POST', tenant.token, {
    expectedVersion: validatedReady.json.version - 1, idempotencyKey: randomUUID(),
  });
  assert.equal(stalePublish.status, 409);
  const published = await request(publishPath, 'POST', tenant.token, {
    expectedVersion: validatedReady.json.version, idempotencyKey: randomUUID(),
  });
  assert.equal(published.status, 201, JSON.stringify(published.json));
  assert.equal(published.json.status, 'PUBLISHED');
  const publishedBeforeFork = await prisma.scheduleRevision.findUniqueOrThrow({
    where: { id: original.id }, include: { shifts: { include: { assignments: true } } },
  });
  assert.equal(publishedBeforeFork.shifts[0].assignments[0].employeeId, manuallyAssigned);

  const publishedBase = `/workspaces/${tenant.workspaceId}/schedules/${scheduleId}/revisions/${original.id}/published`;
  const pdfPath = `${publishedBase}/pdf?paper=A4&layout=detail`;
  const xlsxPath = `${publishedBase}/xlsx`;
  assert.equal((await requestBytes(pdfPath)).status, 401);
  assert.equal((await requestBytes(xlsxPath)).status, 401);
  const viewer = await createOwner('f312-viewer');
  const viewerRow = await prisma.user.findUniqueOrThrow({ where: { email: viewer.email }, select: { id: true } });
  await prisma.workspaceMembership.create({ data: { userId: viewerRow.id, organizationId: tenant.workspaceId, role: 'VIEWER' } });
  assert.equal((await requestBytes(pdfPath, viewer.token)).status, 403);
  assert.equal((await requestBytes(xlsxPath, viewer.token)).status, 403);
  assert.equal((await requestBytes(`/workspaces/${foreign.workspaceId}/schedules/${scheduleId}/revisions/${original.id}/published/pdf`, foreign.token)).status, 404);
  assert.equal((await requestBytes(`/workspaces/${foreign.workspaceId}/schedules/${scheduleId}/revisions/${original.id}/published/xlsx`, foreign.token)).status, 404);

  const pdf = await requestBytes(pdfPath, tenant.token);
  assert.equal(pdf.status, 200);
  assert.equal(pdf.bytes.subarray(0, 4).toString(), '%PDF');
  assert.match(pdf.headers.get('content-type') ?? '', /application\/pdf/u);
  const pdfText = execFileSync('pdftotext', ['-', '-'], { input: pdf.bytes, encoding: 'utf8' });
  assert.match(pdfText, /UNVERIFIED_EXTERNAL/u);
  assert.match(pdfText, new RegExp(`Synthetic temporary cover ${profile.id}`, 'u'));
  assert.match(pdfText, /\+1 gün/u, 'PDF preserves overnight shift end-day information');
  const pdfAudit = await prisma.auditEvent.findFirstOrThrow({ where: {
    organizationId: tenant.workspaceId, aggregateId: original.id, action: 'scheduling.schedule.pdf_exported',
  }, orderBy: { createdAt: 'desc' } });
  assert.equal(pdfAudit.payload.fileSha256, createHash('sha256').update(pdf.bytes).digest('hex'));

  const xlsx = await requestBytes(xlsxPath, tenant.token);
  assert.equal(xlsx.status, 200);
  assert.equal(xlsx.bytes.subarray(0, 2).toString(), 'PK');
  assert.match(xlsx.headers.get('content-disposition') ?? '', /nobet-cizelgesi-r1\.xlsx/u);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(xlsx.bytes);
  assert.deepEqual(workbook.worksheets.map(({ name }) => name), ['Aylık Çizelge', 'Kişi Toplamları', 'Vardiya Detayları', 'Geçici Personel Notları']);
  const totalsSheet = workbook.getWorksheet('Kişi Toplamları');
  const assignedName = tenant.employeeNames[tenant.employeeIds.indexOf(manuallyAssigned)];
  const assignedTotalsRow = totalsSheet.getColumn(1).values.findIndex((value) => value === assignedName);
  assert.ok(assignedTotalsRow > 0, 'person totals include the assigned synthetic employee');
  assert.equal(totalsSheet.getCell(assignedTotalsRow, 3).value, 1);
  assert.match(String(workbook.getWorksheet('Vardiya Detayları').getCell('E6').value), /\+1 gün/u);
  assert.equal(workbook.getWorksheet('Vardiya Detayları').getCell('F6').value, `${assignedName} (Hemşire)`);
  assert.equal(workbook.getWorksheet('Geçici Personel Notları').getCell('A7').value, 'UNVERIFIED_EXTERNAL');
  assert.equal(workbook.getWorksheet('Geçici Personel Notları').getCell('B7').value, `Synthetic temporary cover ${profile.id}`);
  assert.equal(JSON.stringify(workbook.worksheets.map((sheet) => sheet.getSheetValues())).includes(foreign.employeeNames[0]), false);
  const xlsxAudit = await prisma.auditEvent.findFirstOrThrow({ where: {
    organizationId: tenant.workspaceId, aggregateId: original.id, action: 'scheduling.schedule.xlsx_exported',
  }, orderBy: { createdAt: 'desc' } });
  assert.equal(xlsxAudit.payload.fileSha256, createHash('sha256').update(xlsx.bytes).digest('hex'));

  const schedule = await prisma.schedule.findUniqueOrThrow({ where: { id: scheduleId, organizationId: tenant.workspaceId }, select: { version: true, currentPublishedRevisionId: true } });
  const forked = await request(`/workspaces/${tenant.workspaceId}/schedules/${scheduleId}/revisions`, 'POST', tenant.token, {
    sourceRevisionId: original.id, expectedVersion: schedule.version,
  });
  assert.equal(forked.status, 201, JSON.stringify(forked.json));
  assert.equal(forked.json.status, 'DRAFT');
  assert.equal(forked.json.parentRevisionId, original.id);
  assert.equal(await prisma.scheduleRevision.count({ where: { id: original.id, status: 'PUBLISHED', version: publishedBeforeFork.version } }), 1);
  const publishedAfterFork = await prisma.scheduleRevision.findUniqueOrThrow({ where: { id: original.id }, include: { shifts: { include: { assignments: true } } } });
  assert.deepEqual(publishedAfterFork, publishedBeforeFork);
  assert.equal((await prisma.schedule.findUniqueOrThrow({ where: { id: scheduleId } })).currentPublishedRevisionId, original.id);
  const repeatedExport = await requestBytes(xlsxPath, tenant.token);
  assert.equal(repeatedExport.status, 200);
  const repeatedExportAudit = await prisma.auditEvent.findFirstOrThrow({ where: {
    organizationId: tenant.workspaceId, aggregateId: original.id, action: 'scheduling.schedule.xlsx_exported',
  }, orderBy: { createdAt: 'desc' } });
  assert.equal(repeatedExportAudit.payload.fileSha256, createHash('sha256').update(repeatedExport.bytes).digest('hex'));
  assert.equal(repeatedExportAudit.payload.fileBytes, repeatedExport.bytes.byteLength);
}

test('F4-06 public and private synthetic pilots complete secure schedule lifecycle in isolated same-name workspaces', { timeout: 360_000 }, async () => {
  for (const profile of pilotProfiles) await runPilotScheduleLifecycle(profile);
});
