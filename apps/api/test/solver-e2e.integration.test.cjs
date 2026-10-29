const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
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

async function createOwner(label) {
  const email = `${label}-${randomUUID()}@example.test`;
  testEmails.add(email);
  const password = 'synthetic-test-password-never-used-in-production!';
  assert.equal((await request('/auth/register', 'POST', undefined, { email, password })).status, 202);
  const verification = generatedEmails.findLast((message) => message.email === email);
  assert.ok(verification);
  assert.equal((await request('/auth/verify-email', 'POST', undefined, { token: verification.token })).status, 200);
  const login = await request('/auth/login', 'POST', undefined, { email, password });
  assert.equal(login.status, 200);
  return { email, token: login.json.accessToken };
}

async function createTenant(label, employeeCount) {
  const owner = await createOwner(`${label}-owner`);
  const created = await request('/workspaces', 'POST', owner.token, { hospitalName: `Synthetic ${label} Hospital`, unitName: 'Synthetic Unit' });
  assert.equal(created.status, 201);
  const workspaceId = created.json.id;
  const user = await prisma.user.findUniqueOrThrow({ where: { email: owner.email }, select: { id: true } });
  const department = await prisma.department.create({ data: { organizationId: workspaceId, name: `Synthetic ${label} Department` } });
  const employees = await prisma.employee.createMany({ data: Array.from({ length: employeeCount }, (_, index) => ({
    organizationId: workspaceId,
    departmentId: department.id,
    fullName: `Synthetic ${label} Staff ${String(index + 1).padStart(3, '0')}`,
    profession: 'NURSE',
    fte: 1,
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
    checksum: checksumRuleSetSnapshot(policy, 2), snapshot: policy, createdBy: user.id,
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
  const measurement = {
    staff: job.employeeCount,
    days: job.shifts.length / 3,
    shifts: job.shifts.length,
    outcome: result.result?.status ?? result.errorCode,
    queueLatencyMs: row.startedAt ? row.startedAt.getTime() - row.createdAt.getTime() : null,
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
    assert.ok(metric.queueLatencyMs >= 0);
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
      const schedule = await createScheduleAndShifts(twenty, { days: 30, employeeCount: 20, label: `twenty-repeat-${index}` });
      return startJob(twenty, schedule);
    }),
    ...Array.from({ length: 2 }, async (_, index) => {
      const schedule = await createScheduleAndShifts(fifty, { days: 31, employeeCount: 50, label: `fifty-repeat-${index}` });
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

  const retrySchedule = await createScheduleAndShifts(twenty, { days: 1, employeeCount: 20, shiftsPerDay: 1, label: 'retry' });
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
  const report = {
    generatedAt: new Date().toISOString(),
    syntheticOnly: true,
    completedScaleRuns: scaleRuns.length,
    p95: {
      endToEndMs: percentile95(scaleMetrics.map(({ endToEndMs }) => endToEndMs)),
      queueLatencyMs: percentile95(scaleMetrics.map(({ queueLatencyMs }) => queueLatencyMs)),
      solverRuntimeMs: percentile95(scaleMetrics.map(({ solverRuntimeMs }) => solverRuntimeMs)),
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
    const reportPath = resolve(process.env.F2_E2E_PERFORMANCE_REPORT_PATH);
    mkdirSync(dirname(reportPath), { recursive: true });
    writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`);
  }
});
