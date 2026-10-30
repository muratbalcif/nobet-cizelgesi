const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Test } = require('@nestjs/testing');
const { PrismaClient } = require('@prisma/client');
const { Queue } = require('bullmq');
const { AppModule } = require('../dist/app.module');
const { IDENTITY_EMAIL_SENDER } = require('../dist/modules/identity/application/identity-email-sender.port');
const { GENERATION_QUEUE_NAME } = require('../dist/modules/optimization/application/generation-queue.port');
const { redisConnection } = require('../dist/modules/optimization/infrastructure/bullmq-generation-queue');
const { GenerationWorker } = require('../dist/modules/optimization/infrastructure/generation.worker');
const { AuthRateLimitGuard } = require('../dist/shared/security/auth-rate-limit.guard');
const { RULE_TEMPLATES_V1 } = require('../dist/modules/policies/domain/industry-rule-templates');

const prisma = new PrismaClient();
const emails = new Map();
const emailSender = {
  async sendVerificationEmail(email, token) { emails.set(email, token); },
  async sendPasswordResetEmail() {},
};
const queueIds = new Set();
const tenants = [];
let app;
let queue;
let processor;
let worker;
let base;

async function request(path, method = 'GET', token, body) {
  const response = await fetch(base + path, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });
  return { status: response.status, json: await response.json() };
}

async function createTenant(label, count) {
  const email = `gp05-${label}-${randomUUID()}@example.test`;
  const password = 'synthetic-test-password-never-used-in-production!';
  assert.equal((await request('/auth/register', 'POST', undefined, { email, password })).status, 202);
  const verify = emails.get(email);
  assert.ok(verify);
  assert.equal((await request('/auth/verify-email', 'POST', undefined, { token: verify })).status, 200);
  const login = await request('/auth/login', 'POST', undefined, { email, password });
  assert.equal(login.status, 200);
  const owner = await prisma.user.findUniqueOrThrow({ where: { email }, select: { id: true } });
  const workspace = await request('/workspaces', 'POST', login.json.accessToken, {
    hospitalName: `Synthetic GP05 ${label}`, unitName: `Synthetic ${label} unit`, timezone: 'Europe/Istanbul', industryCode: 'SECURITY',
  });
  assert.equal(workspace.status, 201, JSON.stringify(workspace.json));
  const workspaceId = workspace.json.id;
  tenants.push({ workspaceId, userId: owner.id });
  const department = await prisma.department.create({ data: { organizationId: workspaceId, name: `Synthetic ${label} department` } });
  const category = await prisma.jobCategory.create({ data: {
    organizationId: workspaceId, code: 'SECURITY_GUARD', displayName: 'Sentetik güvenlik görevlisi',
  } });
  const employeeRows = Array.from({ length: count }, (_, index) => ({
    organizationId: workspaceId, departmentId: department.id, fullName: `Synthetic ${label} staff ${String(index + 1).padStart(3, '0')}`,
    profession: null, jobCategoryId: category.id, fte: 1,
  }));
  await prisma.employee.createMany({ data: employeeRows });
  const employees = await prisma.employee.findMany({ where: { organizationId: workspaceId }, orderBy: { fullName: 'asc' }, select: { id: true } });
  await prisma.employeeSkill.createMany({ data: employees.map(({ id }) => ({ organizationId: workspaceId, employeeId: id, code: 'FIRST_AID' })) });
  const shiftType = await prisma.shiftType.create({ data: {
    organizationId: workspaceId, code: `GP05_${label.toUpperCase()}`, name: `Synthetic ${label} day`,
    startMinute: 480, durationMinutes: 480, period: 'DAY',
  } });
  await prisma.shiftNeedRule.createMany({ data: ['WEEKDAY', 'WEEKEND'].map((dayType) => ({
    organizationId: workspaceId, shiftTypeId: shiftType.id, dayType, requiredCount: 1,
    jobCategoryId: category.id, profession: null, requiredSkillCode: 'FIRST_AID',
  })) });
  const template = RULE_TEMPLATES_V1.find((item) => item.industryCode === 'SECURITY' && item.code === 'BALANCED' && item.version === 1);
  assert.ok(template);
  const profile = await prisma.workspaceRuleProfile.create({ data: { organizationId: workspaceId, currentVersion: 1 } });
  const profileVersion = await prisma.ruleProfileVersion.create({ data: {
    organizationId: workspaceId, profileId: profile.id, version: 1, schemaVersion: 3,
    industryCode: template.industryCode, templateCode: template.code, templateVersion: template.version,
    templateHash: template.checksum, checksum: template.checksum, snapshot: template.snapshot, createdBy: owner.id,
  } });
  return { token: login.json.accessToken, workspaceId, departmentId: department.id, shiftTypeId: shiftType.id, profileVersionId: profileVersion.id, employees };
}

async function prepareAndGenerate(tenant, label, staff, days, offsetDays) {
  const start = new Date();
  start.setUTCHours(0, 0, 0, 0);
  start.setUTCDate(start.getUTCDate() + offsetDays);
  const end = new Date(start);
  end.setUTCDate(end.getUTCDate() + days - 1);
  const startDate = start.toISOString().slice(0, 10);
  const endDate = end.toISOString().slice(0, 10);
  const created = await request(`/workspaces/${tenant.workspaceId}/schedules`, 'POST', tenant.token, {
    departmentId: tenant.departmentId, name: `Synthetic GP05 ${label}`, startDate, endDate,
  });
  assert.equal(created.status, 201, JSON.stringify(created.json));
  const revision = created.json.revisions[0];
  const prepare = await request(`/workspaces/${tenant.workspaceId}/schedules/${created.json.id}/revisions/${revision.id}/prepare-shifts`, 'POST', tenant.token, {
    expectedVersion: revision.version,
  });
  assert.equal(prepare.status, 201, JSON.stringify(prepare.json));
  assert.equal(prepare.json.shiftCount, days);
  assert.equal(prepare.json.ruleProfileVersionId, tenant.profileVersionId);
  const startedAt = Date.now();
  const generated = await request(`/workspaces/${tenant.workspaceId}/schedules/${created.json.id}/generate`, 'POST', tenant.token, {
    revisionId: revision.id, expectedVersion: prepare.json.version, idempotencyKey: randomUUID(),
  });
  assert.equal(generated.status, 201, JSON.stringify(generated.json));
  queueIds.add(generated.json.jobId);
  const deadline = Date.now() + 180_000;
  let result;
  while (Date.now() < deadline) {
    await processor.runBatch(100, 'generation.job.%');
    const state = await request(`/workspaces/${tenant.workspaceId}/generation-jobs/${generated.json.jobId}`, 'GET', tenant.token);
    assert.equal(state.status, 200, JSON.stringify(state.json));
    result = state.json;
    if (['COMPLETED', 'FAILED', 'CANCELLED'].includes(result.status)) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.equal(result?.status, 'COMPLETED', JSON.stringify(result));
  assert.ok(['OPTIMAL', 'FEASIBLE'].includes(result.result.status), JSON.stringify(result.result));
  assert.equal(result.result.independentValidation.valid, true);
  assert.equal(result.result.schemaVersion, '3.0');
  assert.equal(result.result.assignments.length, days);
  assert.equal(result.result.assignments.every((assignment) => tenant.employees.some((person) => person.id === assignment.employeeId)), true);
  const [job, revisionAfter] = await Promise.all([
    prisma.generationJob.findUniqueOrThrow({ where: { jobId: generated.json.jobId } }),
    prisma.scheduleRevision.findUniqueOrThrow({ where: { id: revision.id } }),
  ]);
  assert.equal(job.contractVersion, '3.0');
  assert.equal(job.ruleProfileVersionId, tenant.profileVersionId);
  assert.equal(revisionAfter.status, 'GENERATING');
  const metric = { staff, days, shifts: days, solverRuntimeMs: Number(result.result.runtimeMs ?? 0), queueLatencyMs: job.startedAt.getTime() - job.createdAt.getTime(), endToEndMs: Date.now() - startedAt };
  return { ...metric, scheduleId: created.json.id, revisionId: revision.id, revisionVersion: revisionAfter.version, result, tenant };
}

before(async () => {
  assert.ok(process.env.GP05_GENERIC_SOLVER_ENABLED === 'true', 'V3 integration requires explicit opt-in on an isolated test database');
  const database = new URL(process.env.DATABASE_URL);
  assert.ok(['localhost', '127.0.0.1', '::1'].includes(database.hostname), 'GP-05 integration requires loopback PostgreSQL');
  assert.ok(process.env.REDIS_URL, 'GP-05 integration requires an explicitly isolated Redis URL');
  const redis = new URL(process.env.REDIS_URL);
  assert.ok(['localhost', '127.0.0.1', '::1'].includes(redis.hostname), 'GP-05 integration requires loopback Redis');
  process.env.AUTH_RATE_LIMIT_SECRET = `${randomUUID()}${randomUUID()}`;
  process.env.SOLVER_SNAPSHOT_ENCRYPTION_KEY = Buffer.alloc(32, 75).toString('base64');
  process.env.SOLVER_SNAPSHOT_ENCRYPTION_KEY_ID = 'gp05-test-v1';
  process.env.SOLVER_SNAPSHOT_RETENTION_DAYS = '2';
  process.env.GENERATION_WORKER_ENABLED = 'false';
  process.env.GENERATION_WORKER_CONCURRENCY = '2';
  process.env.GENERATION_JOB_TIMEOUT_SECONDS = '300';
  const testingModule = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(IDENTITY_EMAIL_SENDER).useValue(emailSender)
    .overrideGuard(AuthRateLimitGuard).useValue({ canActivate: () => true })
    .compile();
  app = testingModule.createNestApplication();
  queue = new Queue(GENERATION_QUEUE_NAME, { connection: redisConnection() });
  app.setGlobalPrefix('v1');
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
      const job = await queue.getJob(jobId);
      if (job && await job.getState() !== 'active') await job.remove().catch(() => undefined);
    }
    await queue.close();
  }
  for (const tenant of tenants) {
    await prisma.solverInputSnapshot.deleteMany({ where: { organizationId: tenant.workspaceId } });
    await prisma.generationJob.deleteMany({ where: { organizationId: tenant.workspaceId } });
    await prisma.assignment.deleteMany({ where: { organizationId: tenant.workspaceId } });
    await prisma.shiftInstance.deleteMany({ where: { organizationId: tenant.workspaceId } });
    await prisma.scheduleRevision.deleteMany({ where: { organizationId: tenant.workspaceId } });
    await prisma.schedule.deleteMany({ where: { organizationId: tenant.workspaceId } });
    await prisma.shiftNeedRule.deleteMany({ where: { organizationId: tenant.workspaceId } });
    await prisma.shiftType.deleteMany({ where: { organizationId: tenant.workspaceId } });
    await prisma.employeeSkill.deleteMany({ where: { organizationId: tenant.workspaceId } });
    await prisma.employee.deleteMany({ where: { organizationId: tenant.workspaceId } });
    await prisma.department.deleteMany({ where: { organizationId: tenant.workspaceId } });
    await prisma.auditEvent.deleteMany({ where: { organizationId: tenant.workspaceId } });
    await prisma.outboxEvent.deleteMany({ where: { organizationId: tenant.workspaceId } });
    await prisma.workspaceMembership.deleteMany({ where: { organizationId: tenant.workspaceId } });
    await prisma.organization.deleteMany({ where: { id: tenant.workspaceId } });
    await prisma.session.deleteMany({ where: { userId: tenant.userId } });
    await prisma.user.deleteMany({ where: { id: tenant.userId } });
  }
  await prisma.$disconnect();
  process.env.GENERATION_WORKER_ENABLED = 'false';
});

test('GP-05 V3 generates synthetic schedules at 20/50/100 staff and transitions attested output through READY to immutable PUBLISHED', { timeout: 900_000 }, async () => {
  const observations = [];
  for (const staff of [20, 50, 100]) {
    const tenant = await createTenant(`staff-${staff}`, staff);
    const samples = [];
    for (let repeat = 0; repeat < 3; repeat += 1) {
      const run = await prepareAndGenerate(tenant, `${staff}-${repeat}`, staff, 30, 60 + repeat * 45);
      observations.push({ staff, repeat: repeat + 1, days: run.days, solverRuntimeMs: run.solverRuntimeMs, queueLatencyMs: run.queueLatencyMs, endToEndMs: run.endToEndMs });
      samples.push(run);
      if (staff === 20 && repeat === 0) {
        const ready = await request(`/workspaces/${tenant.workspaceId}/schedules/${run.scheduleId}/revisions/${run.revisionId}/transitions`, 'POST', tenant.token, {
          expectedVersion: run.revisionVersion, status: 'READY',
        });
        assert.equal(ready.status, 201, JSON.stringify(ready.json));
        assert.equal(ready.json.status, 'READY');
        const published = await request(`/workspaces/${tenant.workspaceId}/schedules/${run.scheduleId}/revisions/${run.revisionId}/publish`, 'POST', tenant.token, {
          expectedVersion: ready.json.version, idempotencyKey: randomUUID(),
        });
        assert.equal(published.status, 201, JSON.stringify(published.json));
        assert.equal(published.json.status, 'PUBLISHED');
        const immutableBefore = await prisma.scheduleRevision.findUniqueOrThrow({ where: { id: run.revisionId }, include: { shifts: { include: { assignments: true } } } });
        const staleEdit = await request(`/workspaces/${tenant.workspaceId}/schedules/${run.scheduleId}/revisions/${run.revisionId}`, 'PATCH', tenant.token, {
          expectedVersion: published.json.version, startDate: new Date().toISOString().slice(0, 10), endDate: new Date().toISOString().slice(0, 10),
        });
        assert.ok(staleEdit.status >= 400);
        const immutableAfter = await prisma.scheduleRevision.findUniqueOrThrow({ where: { id: run.revisionId }, include: { shifts: { include: { assignments: true } } } });
        assert.deepEqual(immutableAfter, immutableBefore);
      }
    }
    const p95 = (key) => {
      const values = samples.map((sample) => sample[key]).sort((left, right) => left - right);
      return values[Math.ceil(values.length * 0.95) - 1];
    };
    console.log(`GP05_V3_PERFORMANCE ${JSON.stringify({ staff, repetitions: samples.length, solverRuntimeP95Ms: p95('solverRuntimeMs'), queueLatencyP95Ms: p95('queueLatencyMs'), endToEndP95Ms: p95('endToEndMs') })}`);
  }
  assert.equal(observations.length, 9);
  console.log(`GP05_V3_PERFORMANCE_SAMPLES ${JSON.stringify(observations)}`);
});
